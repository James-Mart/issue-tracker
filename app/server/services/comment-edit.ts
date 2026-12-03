import {
  commentEditAuthorSchema,
  commentEditRequestSchema,
  formatZodError,
  type Comment,
  type CommentEdit,
  type CommentMessage,
  type CommentsResponse,
  type Issue,
  type ThreadView,
} from "../schemas.js";
import { IssueError } from "./errors.js";
import { appendCommentLogRecords } from "./comment-append.js";
import {
  assertCommentCapability,
  commentHostFor,
  commentsFromHost,
  type CommentHost,
} from "./comment-host.js";
import { serialize } from "./issues.js";
import { readCommentLog } from "./comment-log.js";
import { findThreadRoot } from "./thread-events.js";

/** Reasons a comment edit is refused. `resolved` is a thread that is no longer open. */
export type CommentEditRefusal =
  | "submitted"
  | "linked"
  | "question"
  | "researcher reply"
  | "note"
  | "resolved"
  | "dismissed"
  | "github";

const RESEARCHER_ROLE = "agent";
const RESEARCHER_NAME = "Researcher";

export function isResearcherReply(
  message: Pick<Comment, "replyTo" | "role" | "name">,
): boolean {
  return (
    message.replyTo !== undefined &&
    message.role === RESEARCHER_ROLE &&
    message.name === RESEARCHER_NAME
  );
}

/**
 * One definition of the editability rule. Null means the comment may be edited.
 * Researcher replies are checked before the thread, so a researcher answer on
 * an otherwise editable thread still refuses as `researcher reply`.
 */
export function commentEditReason(
  issueKind: Issue["kind"] | "effort",
  message: Pick<Comment, "replyTo" | "role" | "name" | "source">,
  thread: ThreadView | undefined,
  root: Pick<Comment, "anchor"> | undefined,
  submittedRootIds: ReadonlySet<string>,
): CommentEditRefusal | null {
  if (message.source?.kind === "github") return "github";
  if (isResearcherReply(message)) return "researcher reply";
  if (thread?.kind === "question") return "question";
  if (
    issueKind !== "review" ||
    thread === undefined ||
    root?.anchor === undefined
  ) {
    return "note";
  }
  if (submittedRootIds.has(thread.rootId)) return "submitted";
  if (thread.linkedTaskId !== undefined) return "linked";
  if (thread.state !== "open") return thread.state;
  return null;
}

export function commentEditRefusalMessage(
  commentId: string,
  reason: CommentEditRefusal,
): string {
  return `cannot edit comment "${commentId}": ${reason}`;
}

function submittedRootIds(host: CommentHost): Set<string> {
  if (host.kind !== "review") return new Set();
  return new Set(host.submissions.flatMap((submission) => submission.threadIds));
}

function editRefusalFor(
  host: CommentHost,
  message: Pick<Comment, "id" | "replyTo" | "role" | "name" | "source">,
  threadsByRoot: Map<string, ThreadView>,
  messagesById: Map<string, Pick<Comment, "anchor">>,
  submitted: ReadonlySet<string>,
): CommentEditRefusal | null {
  const rootId = message.replyTo ?? message.id;
  return commentEditReason(
    host.kind,
    message,
    threadsByRoot.get(rootId),
    messagesById.get(rootId),
    submitted,
  );
}

/** Set `editable` on every message of a comments view. */
export function withEditableFlag(
  host: CommentHost,
  response: CommentsResponse,
): CommentsResponse {
  const submitted = submittedRootIds(host);
  const threadsByRoot = new Map(
    response.threads.map((thread) => [thread.rootId, thread]),
  );
  const messagesById = new Map(
    response.messages.map((message) => [message.id, message]),
  );
  return {
    ...response,
    messages: response.messages.map((message) => ({
      ...message,
      editable:
        editRefusalFor(
          host,
          message,
          threadsByRoot,
          messagesById,
          submitted,
        ) === null,
    })),
  };
}

/**
 * Append a comment-edit when the comment is editable. The original comment
 * line stays. Callers see the latest body because the log is folded on read.
 * The comments watcher publishes the comments event from that append.
 * `raw` is the `{ body }` request. `author` is the editor (`human` on HTTP).
 */
export function editComment(
  issueId: string,
  commentId: string,
  raw: unknown,
  author: { role: string; name?: string },
): Promise<CommentMessage> {
  return serialize(() => {
    const host = commentHostFor(issueId);
    assertCommentCapability(host);
    const body = commentEditRequestSchema.safeParse(raw);
    if (!body.success) {
      throw new IssueError(
        "validation",
        formatZodError(body.error, "invalid comment edit"),
      );
    }
    const editor = commentEditAuthorSchema.safeParse(
      author.name !== undefined ? author : { role: author.role },
    );
    if (!editor.success) {
      throw new IssueError(
        "validation",
        formatZodError(editor.error, "invalid comment edit"),
      );
    }
    const log = readCommentLog(issueId);
    const view = commentsFromHost(issueId, log, host);
    const message = view.messages.find((item) => item.id === commentId);
    if (!message) {
      throw new IssueError("not_found", `unknown comment "${commentId}"`);
    }
    const rootId = message.replyTo ?? message.id;
    const root = findThreadRoot(log.messages, rootId);
    const reason = commentEditReason(
      host.kind,
      message,
      view.threads.find((thread) => thread.rootId === rootId),
      root,
      submittedRootIds(host),
    );
    if (reason) {
      throw new IssueError(
        "conflict",
        commentEditRefusalMessage(commentId, reason),
      );
    }
    const record: CommentEdit = {
      type: "comment-edit",
      commentId,
      body: body.data.body,
      at: new Date().toISOString(),
      role: editor.data.role,
      ...(editor.data.name !== undefined ? { name: editor.data.name } : {}),
    };
    appendCommentLogRecords(issueId, [record]);
    return { ...message, body: record.body, editable: true };
  });
}
