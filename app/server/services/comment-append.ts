import { appendFileSync, existsSync, readFileSync } from "fs";
import { randomUUID } from "crypto";
import {
  isLineAnchor,
  parseCommentInput,
  type Comment,
  type CommentInput,
  type CommentsResponse,
  type Issue,
} from "../schemas.js";
import { validateFullCommitSha } from "./commit-sha.js";
import {
  assertCommentCapability,
  commentHostFor,
  commentsFromHost,
} from "./comment-host.js";
import { IssueError } from "./errors.js";
import {
  commentsPathOf,
  serialize,
} from "./issues.js";
import { placeAnchorInReviewDiff } from "./review-anchor-diff.js";
import { assertStoreWritable } from "./store-read-only.js";
import { splitCommentLog } from "./thread-state.js";

export function readComments(id: string, issues?: Issue[]): CommentsResponse {
  const host = commentHostFor(id);
  const path = commentsPathOf(id);
  if (!existsSync(path)) return { messages: [], threads: [], problems: [] };
  return commentsFromHost(id, splitCommentLog(id, readFileSync(path, "utf8")), host, issues);
}

/** Validate and stamp one comment. Caller writes it inside `serialize`. */
export function buildStoredComment(
  issueId: string,
  input: CommentInput,
  messages?: Comment[],
  at?: string,
): Comment {
  const parsed = parseCommentInput(input);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  validateCommentAppend(issueId, parsed.input, messages);
  return {
    ...parsed.input,
    id: randomUUID(),
    at: at ?? new Date().toISOString(),
  };
}

/** Append JSONL records in one write. Caller holds `serialize`. */
export function appendCommentLogRecords(id: string, records: unknown[]): void {
  appendFileSync(
    commentsPathOf(id),
    records.map((record) => `${JSON.stringify(record)}\n`).join(""),
  );
}

function validateCommentAppend(
  issueId: string,
  input: CommentInput,
  messages?: Comment[],
): void {
  if (input.kind !== undefined && commentHostFor(issueId).kind !== "review") {
    throw new IssueError("validation", "comment kind is only valid on a review");
  }

  if (input.anchor) {
    validateFullCommitSha(input.anchor.commitSha);
    if (
      isLineAnchor(input.anchor) &&
      input.anchor.startLine !== undefined &&
      input.anchor.startLine > input.anchor.line
    ) {
      throw new IssueError(
        "validation",
        `anchor.startLine (${input.anchor.startLine}) must not be greater than anchor.line (${input.anchor.line})`,
      );
    }
  }

  const githubSource = input.source?.kind === "github" ? input.source : undefined;
  const known =
    input.replyTo !== undefined || githubSource !== undefined
      ? (messages ?? readComments(issueId).messages)
      : [];

  if (githubSource) {
    const sourceId = githubSource.id;
    if (
      known.some(
        (message) => message.source?.kind === "github" && message.source.id === sourceId,
      )
    ) {
      throw new IssueError(
        "validation",
        `comment source "${sourceId}" is already on this issue`,
      );
    }
  }

  if (!input.replyTo) return;

  if (input.anchor) {
    throw new IssueError(
      "validation",
      "replyTo and anchor cannot be set on the same comment",
    );
  }

  const root = known.find((message) => message.id === input.replyTo);
  if (!root) {
    throw new IssueError(
      "validation",
      `replyTo references unknown comment "${input.replyTo}"`,
    );
  }
  if (root.replyTo) {
    throw new IssueError(
      "validation",
      `replyTo must name a thread root, not a reply (comment "${input.replyTo}" has replyTo "${root.replyTo}")`,
    );
  }
}

/** A new review thread must sit where GitHub could take it; mirrored comments already do. */
async function assertReviewAnchorPlaceable(id: string, input: CommentInput): Promise<void> {
  if (!input.anchor || input.source?.kind === "github") return;
  const host = commentHostFor(id);
  if (host.kind !== "review") return;
  assertStoreWritable();
  validateFullCommitSha(input.anchor.commitSha);
  await placeAnchorInReviewDiff(host, input.anchor);
}

export async function appendComment(
  id: string,
  input: CommentInput,
  options?: { at?: string; messages?: Comment[] },
): Promise<Comment> {
  await assertReviewAnchorPlaceable(id, input);
  return serialize(() => {
    assertStoreWritable();
    assertCommentCapability(commentHostFor(id));
    if (options?.at !== undefined && Number.isNaN(Date.parse(options.at))) {
      throw new IssueError(
        "validation",
        `comment at is not a timestamp: ${options.at}`,
      );
    }
    const message = buildStoredComment(
      id,
      input,
      options?.messages,
      options?.at,
    );
    appendCommentLogRecords(id, [message]);
    return message;
  });
}
