import {
  commentEditSchema,
  formatZodError,
  type Comment,
  type CommentEdit,
  type CommentInput,
  type ThreadEvent,
} from "../schemas.js";
import { githubOwnsResolution } from "../../src/features/issues/lib/thread-resolution.js";
import { appendComment, appendCommentLogRecords, readComments } from "./comment-append.js";
import { IssueError } from "./errors.js";
import { readAll, requireKindCapability, serialize } from "./issues.js";
import {
  fetchPrComments,
  type GitHubThreadResolution,
  type MirroredComment,
  type MirroredEdit,
} from "./pr-comment-fetch.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import type { PrSyncStepResult } from "./pr-sync-driver.js";
import { reevaluateReviewSubmissions } from "./review-tasking.js";
import { reviewPullRequestUrl } from "./reviews.js";
import { subtreeIds } from "./subtree.js";

const cursors = new Map<string, string>();

const reviewTails = new Map<string, Promise<void>>();

/**
 * Run `job` while no other GitHub comment exchange for `reviewId` is in
 * flight. A mirror pass snapshots which GitHub ids are already stored before
 * it fetches, so a publish must not land between that snapshot and its writes.
 */
export function withReviewCommentExchange<T>(
  reviewId: string,
  job: () => Promise<T>,
): Promise<T> {
  const prev = reviewTails.get(reviewId) ?? Promise.resolve();
  const run = prev.then(job, job);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  reviewTails.set(reviewId, tail);
  void tail.finally(() => {
    if (reviewTails.get(reviewId) === tail) reviewTails.delete(reviewId);
  });
  return run;
}

/** @internal Drop per-review fetch cursors between tests. */
export function resetPrCommentMirrorForTests(): void {
  cursors.clear();
}

function commentInputOf(comment: MirroredComment): CommentInput {
  const {
    createdAt: _createdAt,
    replyToSourceId: _replyToSourceId,
    ...input
  } = comment;
  return input;
}

/**
 * Walk `replyToSourceId` to the thread root and return that root's tracker
 * comment id. Undefined when the parent was not mirrored (blank body, deleted
 * actor, or a pending draft) — that reply has no thread to join.
 */
function resolveReplyTo(
  sourceId: string,
  bySource: Map<string, MirroredComment>,
  storedBySource: Map<string, string>,
  messages: Comment[],
): string | undefined {
  const seen = new Set<string>();
  let current = sourceId;
  for (;;) {
    if (seen.has(current)) {
      throw new IssueError(
        "gh-failed",
        `gh graphql returned a review reply cycle at ${current}`,
      );
    }
    seen.add(current);
    const parent = bySource.get(current);
    if (parent?.replyToSourceId) {
      current = parent.replyToSourceId;
      continue;
    }
    const storedId = storedBySource.get(current);
    if (!storedId) return undefined;
    const stored = messages.find((message) => message.id === storedId);
    if (stored?.replyTo) return stored.replyTo;
    return storedId;
  }
}

async function landComment(
  reviewId: string,
  comment: MirroredComment,
  replyTo: string | undefined,
  messages: Comment[],
  seen: Set<string>,
  storedBySource: Map<string, string>,
): Promise<void> {
  if (seen.has(comment.source.id)) return;
  const input = commentInputOf(comment);
  const stored = await appendComment(
    reviewId,
    replyTo ? { ...input, replyTo } : input,
    { at: comment.createdAt, messages },
  );
  messages.push(stored);
  seen.add(comment.source.id);
  storedBySource.set(comment.source.id, stored.id);
}

/**
 * Append `comment-edit` records for GitHub bodies that differ from the
 * tracker copy. A source id with no tracker copy is left alone — the comment
 * lands, when it lands, with the current body. A comment GitHub no longer
 * returns is not in `edits`, so the tracker copy stays.
 */
async function applyMirroredEdits(
  reviewId: string,
  edits: MirroredEdit[],
): Promise<void> {
  if (edits.length === 0) return;
  await serialize(() => {
    requireKindCapability(reviewId, "comments");
    const current = new Map<
      string,
      { id: string; body: string; role: string; name?: string }
    >();
    for (const message of readComments(reviewId).messages) {
      if (message.source?.kind !== "github") continue;
      current.set(message.source.id, {
        id: message.id,
        body: message.body,
        role: message.role,
        name: message.name,
      });
    }
    const records: CommentEdit[] = [];
    for (const edit of edits) {
      const stored = current.get(edit.sourceId);
      if (!stored || stored.body === edit.body) continue;
      const parsed = commentEditSchema.safeParse({
        type: "comment-edit",
        commentId: stored.id,
        body: edit.body,
        at: edit.editedAt,
        role: stored.role,
        ...(stored.name !== undefined ? { name: stored.name } : {}),
      });
      if (!parsed.success) {
        throw new IssueError(
          "validation",
          formatZodError(parsed.error, "invalid mirrored comment edit"),
        );
      }
      records.push(parsed.data);
      stored.body = edit.body;
    }
    if (records.length > 0) appendCommentLogRecords(reviewId, records);
  });
}

/**
 * Append a `resolved` or `unresolved` event, by `github`, on each tracker
 * thread GitHub owns whose state differs from GitHub's. A thread with no
 * tracker root is left alone.
 */
async function applyGitHubResolutions(
  reviewId: string,
  resolutions: GitHubThreadResolution[],
): Promise<void> {
  if (resolutions.length === 0) return;
  await serialize(() => {
    requireKindCapability(reviewId, "comments");
    const { messages, threads } = readComments(reviewId);
    const rootBySource = new Map<string, string>();
    for (const message of messages) {
      if (message.replyTo || !githubOwnsResolution(message)) continue;
      rootBySource.set(message.source.id, message.id);
    }
    const threadByRoot = new Map(threads.map((thread) => [thread.rootId, thread]));
    const at = new Date().toISOString();
    const records: ThreadEvent[] = [];
    for (const { rootSourceId, resolved } of resolutions) {
      const rootId = rootBySource.get(rootSourceId);
      const thread = rootId ? threadByRoot.get(rootId) : undefined;
      if (!thread || thread.kind !== "review") continue;
      if (resolved === (thread.state === "resolved")) continue;
      records.push({
        type: "thread-event",
        threadId: thread.rootId,
        event: resolved ? "resolved" : "unresolved",
        by: { role: "github" },
        at,
      });
    }
    if (records.length === 0) return;
    appendCommentLogRecords(reviewId, records);
    for (const record of records) {
      reevaluateReviewSubmissions(reviewId, record.threadId);
    }
  });
}

/** Reviews in the Project with a pull request: stored, or else the Story's `prUrl`. */
function reviewsToMirror(projectId: string): { id: string; prUrl: string }[] {
  const { issues } = readAll();
  const inProject = subtreeIds(issues, projectId);
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  return issues
    .flatMap((issue) => {
      if (issue.kind !== "review" || !inProject.has(issue.id)) return [];
      const prUrl = reviewPullRequestUrl(issue, byId);
      return prUrl ? [{ id: issue.id, prUrl }] : [];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function mirrorReviewComments(
  reviewId: string,
  prUrl: string,
  workspace: string,
): Promise<void> {
  const startedAt = new Date().toISOString();
  const since = cursors.get(reviewId);
  const { comments, edits, resolutions } = await fetchPrComments(
    prUrl,
    since,
    workspace,
  );
  const messages = readComments(reviewId).messages;
  const seen = new Set<string>();
  const storedBySource = new Map<string, string>();
  for (const message of messages) {
    if (message.source?.kind !== "github") continue;
    seen.add(message.source.id);
    storedBySource.set(message.source.id, message.id);
  }
  const bySource = new Map(comments.map((comment) => [comment.source.id, comment]));
  const roots = comments.filter((comment) => comment.replyToSourceId === undefined);
  const replies = comments.filter(
    (comment): comment is MirroredComment & { replyToSourceId: string } =>
      comment.replyToSourceId !== undefined,
  );
  for (const comment of roots) {
    await landComment(reviewId, comment, undefined, messages, seen, storedBySource);
  }
  for (const comment of replies) {
    const replyTo = resolveReplyTo(
      comment.replyToSourceId,
      bySource,
      storedBySource,
      messages,
    );
    if (!replyTo) continue;
    await landComment(reviewId, comment, replyTo, messages, seen, storedBySource);
  }
  await applyMirroredEdits(reviewId, edits);
  await applyGitHubResolutions(reviewId, resolutions);
  cursors.set(reviewId, startedAt);
}

/**
 * Sync-pass step after PR reconcile. Lands conversation comments, review
 * summaries, and inline review threads on each review that has a pull
 * request, including bot authors, then appends a `comment-edit` when a
 * fetched body differs from the tracker copy, and records GitHub's resolved
 * state on each thread GitHub owns. Nothing is written to a Story
 * or posted back to GitHub. A comment GitHub no longer returns stays. The
 * first pass for a review in this process fetches full history; later passes
 * fetch items updated since that pass. A failing review does not stop the
 * others; every failure is named in `error`.
 */
export async function mirrorPrComments(
  projectId: string,
  previous: PrSyncStepResult,
): Promise<PrSyncStepResult> {
  const reviews = reviewsToMirror(projectId);
  if (reviews.length === 0) return previous;
  let workspace: string;
  try {
    workspace = requireProjectWorkspace(projectId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ...previous, error: message };
  }
  const failures: string[] = [];
  for (const review of reviews) {
    try {
      await withReviewCommentExchange(review.id, () =>
        mirrorReviewComments(review.id, review.prUrl, workspace),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${review.id}: ${message}`);
    }
  }
  return failures.length > 0 ? { ...previous, error: failures.join("; ") } : previous;
}
