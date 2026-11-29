import type { CommentsResponse, Issue } from "../schemas.js";
import { kindCapabilityRefusal, kindHas } from "../kind.js";
import { IssueError } from "./errors.js";
import { isEffortDirectory } from "./effort-store.js";
import { linkableTaskStatuses, readAll, readIssueOrThrow } from "./issues.js";
import { commentsFromLog, type CommentLog } from "./thread-state.js";

export type CommentHost = Issue | { kind: "effort" };

/** Issue record, or `{ kind: "effort" }` when the id is an Effort directory. */
export function commentHostFor(id: string): CommentHost {
  if (isEffortDirectory(id)) return { kind: "effort" };
  return readIssueOrThrow(id);
}

/** Efforts are not an issue kind, so the comments capability check does not apply. */
export function assertCommentCapability(host: CommentHost): void {
  if (host.kind === "effort") return;
  if (!kindHas(host.kind, "comments")) {
    throw new IssueError("validation", kindCapabilityRefusal(host.kind, "comments"));
  }
}

/** Fold a comment log. Efforts have no review tasks to link. */
export function commentsFromHost(
  id: string,
  log: CommentLog,
  host: CommentHost,
  issues?: Issue[],
): CommentsResponse {
  if (host.kind === "effort") return commentsFromLog(id, log);
  return commentsFromLog(
    id,
    log,
    linkableTaskStatuses(host, issues ?? readAll().issues),
  );
}
