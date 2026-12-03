import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { z } from "zod";
import type { LineCommentAnchor } from "../../src/features/issues/lib/comment-anchor.js";
import { commentsToPostToGitHub } from "../../src/features/reviews/lib/review-github-post.js";
import { submittableRootIds } from "../../src/features/reviews/lib/review-submittable.js";
import {
  formatZodError,
  isLineAnchor,
  type Comment,
  type CommentPublished,
  type GitHubCommentSource,
} from "../schemas.js";
import {
  githubReviewBodySchema,
  type GitHubReviewEvent,
  type GitHubReviewResult,
  type ReviewIssue,
} from "../schemas/review.js";
import { appendCommentLogRecords, readComments } from "./comment-append.js";
import { assertCommentCapability, commentHostFor } from "./comment-host.js";
import { parsePrUrl, runGh } from "./delivery.js";
import { IssueError } from "./errors.js";
import { readAll, serialize } from "./issues.js";
import { withReviewCommentExchange } from "./pr-comment-mirror.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import { placeAnchorInReviewDiff } from "./review-anchor-diff.js";
import { readReviewView, reviewPullRequestUrl } from "./reviews.js";
import { assertStoreWritable } from "./store-read-only.js";
import { setThreadInclusion } from "./thread-events.js";

/*
 * Posting to GitHub speaks as the human's `gh` login, so this module is wired
 * to the UI route only. The CLI and agent tools must not reach it.
 * Request and response shapes follow GitHub REST API version 2022-11-28.
 */

const API_VERSION_HEADER = ["-H", "X-GitHub-Api-Version: 2022-11-28"];

const createdReviewSchema = z.object({
  id: z.number().int(),
  html_url: z.string().min(1),
});

const reviewCommentSchema = z.object({
  id: z.number().int(),
  node_id: z.string().min(1),
  html_url: z.string().min(1),
  path: z.string(),
  body: z.string(),
  original_line: z.number().int().nullable().optional(),
  in_reply_to_id: z.number().int().optional(),
});

type ReviewComment = z.infer<typeof reviewCommentSchema>;

const fullDatabaseIdSchema = z.object({
  data: z.object({
    node: z
      .object({ fullDatabaseId: z.union([z.string(), z.number()]).nullable() })
      .nullable(),
  }),
});

type PullRequest = { owner: string; repo: string; number: number };

/** A GitHub review comment as the tracker links it, with the REST id replies need. */
type PostedComment = { source: GitHubCommentSource; restId: string };

type PlannedThread = { root: Comment; toPost: Comment[] };

/** A new root that goes in the review itself as a draft comment. */
type DraftRoot = { comment: Comment; anchor: LineCommentAnchor; githubPath: string };

function parseGhJson<T>(stdout: string, schema: z.ZodType<T>, what: string): T {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    throw new IssueError("gh-failed", `gh returned unreadable JSON for ${what}`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new IssueError("gh-failed", `gh returned an unexpected ${what}`);
  }
  return parsed.data;
}

function postedFrom(comment: ReviewComment): PostedComment {
  return {
    source: { kind: "github", id: comment.node_id, url: comment.html_url },
    restId: String(comment.id),
  };
}

/** Node id of a root GitHub already holds: every planned root this post did not create. */
function githubNodeId(root: Comment): string {
  if (root.source?.kind !== "github") {
    throw new Error(`comment "${root.id}" is not on GitHub`);
  }
  return root.source.id;
}

function repoPath(pr: PullRequest): string {
  return `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`;
}

/** POST `payload` as the JSON request body; nested arrays do not fit `gh api` field flags. */
async function ghPostJson(
  endpoint: string,
  payload: unknown,
  workspace: string,
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "issue-tracker-gh-"));
  try {
    const file = join(dir, "body.json");
    writeFileSync(file, JSON.stringify(payload));
    return await runGh(
      ["api", "--method", "POST", ...API_VERSION_HEADER, endpoint, "--input", file],
      workspace,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function githubSide(side: "old" | "new"): "LEFT" | "RIGHT" {
  return side === "old" ? "LEFT" : "RIGHT";
}

/** Line placement fields shared by a review's draft comments and a single review comment. */
function linePlacement(anchor: LineCommentAnchor) {
  const side = githubSide(anchor.side);
  return {
    line: anchor.line,
    side,
    ...(anchor.startLine !== undefined && anchor.startLine < anchor.line
      ? { start_line: anchor.startLine, start_side: side }
      : {}),
  };
}

/** Included threads with something to post, in the order a local Submit would take them. */
function plannedThreads(review: ReviewIssue): PlannedThread[] {
  const { messages, threads } = readComments(review.id);
  const byId = new Map(messages.map((message) => [message.id, message]));
  return submittableRootIds(threads, review.submissions).flatMap((rootId) => {
    const root = byId.get(rootId);
    if (!root) return [];
    const replies = messages.filter((message) => message.replyTo === rootId);
    const toPost = commentsToPostToGitHub(root, replies);
    return toPost.length > 0 ? [{ root, toPost }] : [];
  });
}

async function linkPublished(
  reviewId: string,
  commentId: string,
  posted: PostedComment,
): Promise<void> {
  const record: CommentPublished = {
    type: "comment-published",
    commentId,
    source: posted.source,
    at: new Date().toISOString(),
  };
  await serialize(() => {
    assertCommentCapability(commentHostFor(reviewId));
    appendCommentLogRecords(reviewId, [record]);
  });
}

function normalizedBody(body: string): string {
  return body.replace(/\r\n/g, "\n").trim();
}

/**
 * Pair each batch root with the comment GitHub created for it. GitHub returns
 * the review's comments without the request order, so a pair needs the same
 * path, line at the review's commit, and body.
 */
function matchCreatedComments(
  drafts: readonly DraftRoot[],
  created: readonly ReviewComment[],
): { matched: Map<string, PostedComment>; unmatched: string[] } {
  const pool = created.filter((comment) => comment.in_reply_to_id === undefined);
  const used = new Set<number>();
  const matched = new Map<string, PostedComment>();
  const unmatched: string[] = [];
  for (const { comment: root, anchor, githubPath } of drafts) {
    const index = pool.findIndex(
      (comment, at) =>
        !used.has(at) &&
        comment.path === githubPath &&
        (comment.original_line == null || comment.original_line === anchor.line) &&
        normalizedBody(comment.body) === normalizedBody(root.body),
    );
    if (index === -1) {
      unmatched.push(root.id);
      continue;
    }
    used.add(index);
    matched.set(root.id, postedFrom(pool[index]!));
  }
  return { matched, unmatched };
}

async function createReview(
  pr: PullRequest,
  workspace: string,
  input: {
    event: GitHubReviewEvent;
    summary: string | undefined;
    commitId: string | undefined;
    drafts: readonly DraftRoot[];
  },
): Promise<z.infer<typeof createdReviewSchema>> {
  const comments = input.drafts.map(({ comment, anchor, githubPath }) => ({
    path: githubPath,
    body: comment.body,
    ...linePlacement(anchor),
  }));
  const stdout = await ghPostJson(
    `${repoPath(pr)}/reviews`,
    {
      event: input.event,
      ...(input.summary !== undefined ? { body: input.summary } : {}),
      ...(input.commitId !== undefined ? { commit_id: input.commitId } : {}),
      ...(comments.length > 0 ? { comments } : {}),
    },
    workspace,
  );
  return parseGhJson(stdout, createdReviewSchema, "pull request review");
}

async function listReviewComments(
  pr: PullRequest,
  reviewId: number,
  workspace: string,
): Promise<ReviewComment[]> {
  const stdout = await runGh(
    [
      "api",
      ...API_VERSION_HEADER,
      "--paginate",
      "--slurp",
      `${repoPath(pr)}/reviews/${reviewId}/comments?per_page=100`,
    ],
    workspace,
  );
  return parseGhJson(stdout, z.array(z.array(reviewCommentSchema)), "review comment list").flat();
}

async function postReviewComment(
  pr: PullRequest,
  root: Comment,
  githubPath: string,
  workspace: string,
): Promise<PostedComment> {
  const anchor = root.anchor!;
  const stdout = await ghPostJson(
    `${repoPath(pr)}/comments`,
    {
      body: root.body,
      commit_id: anchor.commitSha,
      path: githubPath,
      ...(isLineAnchor(anchor) ? linePlacement(anchor) : { subject_type: "file" }),
    },
    workspace,
  );
  return postedFrom(parseGhJson(stdout, reviewCommentSchema, "review comment"));
}

async function postReply(
  pr: PullRequest,
  parentRestId: string,
  reply: Comment,
  workspace: string,
): Promise<PostedComment> {
  const stdout = await ghPostJson(
    `${repoPath(pr)}/comments/${parentRestId}/replies`,
    { body: reply.body },
    workspace,
  );
  return postedFrom(parseGhJson(stdout, reviewCommentSchema, "review comment reply"));
}

async function reviewCommentRestId(nodeId: string, workspace: string): Promise<string> {
  const stdout = await runGh(
    [
      "api",
      "graphql",
      "-f",
      "query=query($id: ID!) { node(id: $id) { ... on PullRequestReviewComment { fullDatabaseId } } }",
      "-f",
      `id=${nodeId}`,
    ],
    workspace,
  );
  const id = parseGhJson(stdout, fullDatabaseIdSchema, "review comment id").data.node
    ?.fullDatabaseId;
  if (id === undefined || id === null) {
    throw new IssueError("gh-failed", `GitHub has no review comment ${nodeId} to reply to`);
  }
  return String(id);
}

/**
 * GitHub path of each new root, checked before anything posts so a thread
 * GitHub would refuse does not leave the rest half posted.
 */
async function placeOnPullRequest(
  review: ReviewIssue,
  roots: readonly Comment[],
): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  const refused: string[] = [];
  for (const root of roots) {
    try {
      paths.set(root.id, (await placeAnchorInReviewDiff(review, root.anchor!)).githubPath);
    } catch (err) {
      if (!(err instanceof IssueError) || err.code !== "validation") throw err;
      refused.push(err.message);
    }
  }
  if (refused.length > 0) {
    throw new IssueError(
      "validation",
      `GitHub cannot take ${refused.length === 1 ? "an included thread" : `${refused.length} included threads`}: ${refused.join("; ")}. Exclude ${refused.length === 1 ? "it" : "them"} to post the rest.`,
    );
  }
  return paths;
}

function requireReview(reviewId: string): ReviewIssue {
  const host = commentHostFor(reviewId);
  if (host.kind !== "review") {
    throw new IssueError("validation", `${reviewId} is not a review`);
  }
  return host;
}

/**
 * Post every included thread's unposted comments to the review's pull request
 * as one GitHub review with `event`. Line comments on one commit go in the
 * review itself. File comments, comments on another commit, and replies outside
 * the review post first, so a failure there submits no review event. A
 * `COMMENT` with no summary and no draft has no body GitHub would take, so
 * its comments post without a review. Each
 * posted comment is linked to its GitHub copy so the mirror lands no duplicate,
 * then each posted thread is excluded from the next submission.
 */
export async function postReviewToGitHub(
  projectId: string,
  reviewId: string,
  raw: unknown,
): Promise<GitHubReviewResult> {
  const body = githubReviewBodySchema.safeParse(raw ?? {});
  if (!body.success) {
    throw new IssueError("validation", formatZodError(body.error, "invalid GitHub review"));
  }
  const { event } = body.data;
  const summary = body.data.summary?.trim() || undefined;
  if (event === "REQUEST_CHANGES" && summary === undefined) {
    throw new IssueError("validation", "GitHub requires a summary to request changes");
  }
  const { issues } = readAll();
  const prUrl = reviewPullRequestUrl(
    readReviewView(projectId, reviewId, issues),
    new Map(issues.map((issue) => [issue.id, issue])),
  );
  if (!prUrl) {
    throw new IssueError("validation", "this review has no pull request");
  }
  const pr = parsePrUrl(prUrl);
  const workspace = requireProjectWorkspace(projectId);

  return withReviewCommentExchange(reviewId, async () => {
    const reviewIssue = requireReview(reviewId);
    const planned = plannedThreads(reviewIssue);
    const newRoots = planned
      .filter((thread) => thread.root.source?.kind !== "github")
      .map((thread) => thread.root);
    const githubPaths = await placeOnPullRequest(reviewIssue, newRoots);
    const lineRoots = newRoots.flatMap((comment): DraftRoot[] =>
      comment.anchor && isLineAnchor(comment.anchor)
        ? [{ comment, anchor: comment.anchor, githubPath: githubPaths.get(comment.id)! }]
        : [],
    );
    // One review places every draft comment at one commit.
    const batchCommit = lineRoots[0]?.anchor.commitSha;
    const drafts = lineRoots.filter((draft) => draft.anchor.commitSha === batchCommit);
    const inReview = new Set(drafts.map((draft) => draft.comment.id));
    const submitsReview = event !== "COMMENT" || summary !== undefined || drafts.length > 0;
    if (!submitsReview && planned.length === 0) {
      throw new IssueError("validation", "add a summary or include comments to post");
    }
    // A post that cannot be linked afterwards would mirror back as a duplicate.
    assertStoreWritable();

    let count = 0;
    let review: z.infer<typeof createdReviewSchema> | undefined;
    const posted = new Map<string, PostedComment>();
    const link = async (commentId: string, comment: PostedComment) => {
      posted.set(commentId, comment);
      await linkPublished(reviewId, commentId, comment);
      count += 1;
    };
    const postReplies = async ({ root, toPost }: PlannedThread) => {
      const replies = toPost.filter((comment) => comment.replyTo !== undefined);
      if (replies.length === 0) return;
      const parent =
        posted.get(root.id)?.restId ?? (await reviewCommentRestId(githubNodeId(root), workspace));
      for (const reply of replies) {
        await link(reply.id, await postReply(pr, parent, reply, workspace));
      }
    };
    try {
      for (const root of newRoots) {
        if (inReview.has(root.id)) continue;
        await link(root.id, await postReviewComment(pr, root, githubPaths.get(root.id)!, workspace));
      }
      for (const thread of planned) {
        if (!inReview.has(thread.root.id)) await postReplies(thread);
      }
      if (submitsReview) {
        review = await createReview(pr, workspace, {
          event,
          summary,
          commitId: batchCommit,
          drafts,
        });
      }
      if (review && drafts.length > 0) {
        const created = await listReviewComments(pr, review.id, workspace);
        const { matched, unmatched } = matchCreatedComments(drafts, created);
        for (const [commentId, comment] of matched) await link(commentId, comment);
        if (unmatched.length > 0) {
          throw new IssueError(
            "gh-failed",
            `could not find GitHub's copy of comment ${unmatched.join(", ")}`,
          );
        }
      }
      for (const thread of planned) {
        if (inReview.has(thread.root.id)) await postReplies(thread);
      }
      for (const thread of planned) {
        await setThreadInclusion(reviewId, thread.root.id, false, { role: "human" });
      }
    } catch (err) {
      if (review === undefined && count === 0) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      const done = review
        ? `GitHub review posted at ${review.html_url}`
        : `${count} comment${count === 1 ? "" : "s"} posted to GitHub without submitting the review`;
      throw new IssueError(
        "conflict",
        `${done}, but ${reason}. Comments already linked will not post again.`,
      );
    }
    return { url: review?.html_url ?? prUrl, posted: count };
  });
}
