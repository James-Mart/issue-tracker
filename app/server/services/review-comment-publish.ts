import { z } from "zod";
import {
  isLineAnchor,
  type Comment,
  type CommentMessage,
  type CommentPublished,
  type CommentSource,
  type CommentsResponse,
} from "../schemas.js";
import { appendCommentLogRecords, readComments } from "./comment-append.js";
import {
  assertCommentCapability,
  commentHostFor,
  type CommentHost,
} from "./comment-host.js";
import { parsePrUrl, runGh } from "./delivery.js";
import { IssueError } from "./errors.js";
import { readAll, serialize } from "./issues.js";
import { withReviewCommentExchange } from "./pr-comment-mirror.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import { reviewPullRequestUrl } from "./reviews.js";
import { assertStoreWritable } from "./store-read-only.js";
import { ancestorChain } from "./subtree.js";

/*
 * Posting to GitHub speaks as the human's `gh` login, so this module is wired
 * to the UI route only. The CLI and agent tools must not reach it.
 */

const ghCreatedCommentSchema = z.object({
  node_id: z.string().min(1),
  html_url: z.string().min(1),
});

const ghDatabaseIdSchema = z.object({
  data: z.object({
    node: z.object({ databaseId: z.number().int().positive() }).nullable(),
  }),
});

type PullRequest = { owner: string; repo: string; number: number };

/**
 * Why `message` cannot be published, or null when it can. GitHub threads
 * replies only under inline review comments, so a reply needs a root that is
 * already on GitHub with an anchor.
 */
function publishRefusal(
  message: Comment,
  byId: ReadonlyMap<string, Comment>,
): string | null {
  if (message.source) return "it is already on GitHub";
  if (message.body.trim().length === 0) return "it has no body";
  if (message.replyTo === undefined) return null;
  const root = byId.get(message.replyTo);
  if (!root?.source) return "its thread is not on GitHub";
  if (!root.anchor) return "GitHub does not thread replies to a conversation comment";
  return null;
}

/** The review's stored pull request, or else its Story's `prUrl`. */
function reviewPullRequestUrlFor(host: CommentHost): string | undefined {
  if (host.kind !== "review") return undefined;
  const { issues } = readAll();
  return reviewPullRequestUrl(host, new Map(issues.map((issue) => [issue.id, issue])));
}

/** Set `publishable` on every message of a review that has a pull request. */
export function withPublishableFlag(
  host: CommentHost,
  response: CommentsResponse,
): CommentsResponse {
  if (!reviewPullRequestUrlFor(host)) return response;
  const byId = new Map(response.messages.map((message) => [message.id, message]));
  return {
    ...response,
    messages: response.messages.map((message) => ({
      ...message,
      publishable: publishRefusal(message, byId) === null,
    })),
  };
}

function createdSource(stdout: string): CommentSource {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    throw new IssueError("gh-failed", "gh api returned unreadable JSON");
  }
  const created = ghCreatedCommentSchema.safeParse(json);
  if (!created.success) {
    throw new IssueError("gh-failed", "gh api returned an unexpected comment");
  }
  return { kind: "github", id: created.data.node_id, url: created.data.html_url };
}

async function reviewCommentDatabaseId(
  nodeId: string,
  workspace: string,
): Promise<number> {
  const stdout = await runGh(
    [
      "api",
      "graphql",
      "-f",
      "query=query($id: ID!) { node(id: $id) { ... on PullRequestReviewComment { databaseId } } }",
      "-f",
      `id=${nodeId}`,
    ],
    workspace,
  );
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    throw new IssueError("gh-failed", "gh graphql returned unreadable JSON");
  }
  const parsed = ghDatabaseIdSchema.safeParse(json);
  if (!parsed.success || !parsed.data.data.node) {
    throw new IssueError(
      "gh-failed",
      `GitHub has no review comment ${nodeId} to reply to`,
    );
  }
  return parsed.data.data.node.databaseId;
}

function anchorFields(anchor: NonNullable<Comment["anchor"]>): string[] {
  const fields = ["-f", `commit_id=${anchor.commitSha}`, "-f", `path=${anchor.path}`];
  if (!isLineAnchor(anchor)) return [...fields, "-f", "subject_type=file"];
  const side = anchor.side === "old" ? "LEFT" : "RIGHT";
  fields.push("-F", `line=${anchor.line}`, "-f", `side=${side}`);
  if (anchor.startLine !== undefined && anchor.startLine < anchor.line) {
    fields.push("-F", `start_line=${anchor.startLine}`, "-f", `start_side=${side}`);
  }
  return fields;
}

/** Post `message` to the pull request in the GitHub shape that matches its place in the thread. */
async function postToPullRequest(
  message: Comment,
  root: Comment | undefined,
  pr: PullRequest,
  workspace: string,
): Promise<CommentSource> {
  const repo = `repos/${pr.owner}/${pr.repo}`;
  const body = ["-f", `body=${message.body}`];
  let endpoint: string;
  let fields: string[] = [];
  if (root?.source) {
    const parentId = await reviewCommentDatabaseId(root.source.id, workspace);
    endpoint = `${repo}/pulls/${pr.number}/comments/${parentId}/replies`;
  } else if (message.anchor) {
    endpoint = `${repo}/pulls/${pr.number}/comments`;
    fields = anchorFields(message.anchor);
  } else {
    endpoint = `${repo}/issues/${pr.number}/comments`;
  }
  const stdout = await runGh(
    ["api", "--method", "POST", endpoint, ...body, ...fields],
    workspace,
  );
  return createdSource(stdout);
}

/**
 * Post one review comment to the review's pull request as the `gh` user, then
 * link the local comment to the GitHub copy so the mirror does not land it a
 * second time.
 */
export async function publishReviewComment(
  reviewId: string,
  commentId: string,
): Promise<CommentMessage> {
  const prUrl = reviewPullRequestUrlFor(commentHostFor(reviewId));
  if (!prUrl) {
    throw new IssueError(
      "validation",
      "only comments on a review with a pull request can be published",
    );
  }
  const pr = parsePrUrl(prUrl);
  const projectId = ancestorChain(reviewId, readAll().issues)[0]!.id;
  const workspace = requireProjectWorkspace(projectId);

  return withReviewCommentExchange(reviewId, async () => {
    const { messages } = readComments(reviewId);
    const byId = new Map(messages.map((message) => [message.id, message]));
    const message = byId.get(commentId);
    if (!message) {
      throw new IssueError("not_found", `unknown comment "${commentId}"`);
    }
    const refusal = publishRefusal(message, byId);
    if (refusal) {
      throw new IssueError(
        "conflict",
        `cannot publish comment "${commentId}": ${refusal}`,
      );
    }
    const root = message.replyTo ? byId.get(message.replyTo) : undefined;
    // A post that cannot be linked afterwards would mirror back as a duplicate.
    assertStoreWritable();
    const source = await postToPullRequest(message, root, pr, workspace);
    const record: CommentPublished = {
      type: "comment-published",
      commentId,
      source,
      at: new Date().toISOString(),
    };
    try {
      await serialize(() => {
        assertCommentCapability(commentHostFor(reviewId));
        appendCommentLogRecords(reviewId, [record]);
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new IssueError(
        "conflict",
        `posted to GitHub at ${source.url} but could not link the local comment (do not publish it again): ${reason}`,
      );
    }
    return { ...message, source };
  });
}
