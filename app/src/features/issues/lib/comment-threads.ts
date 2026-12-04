import {
  type CommentMessage,
  type CommentThreadView,
  type Problem,
  type ResearcherRun,
  type ThreadEventRequest,
  type ThreadView,
} from "@server/schemas";
import { isInclusionThreadEvent } from "@server/schemas/thread-inclusion";
import { isLineAnchor } from "./comment-anchor";
import type { ThreadMessage } from "./comment-outbox";
import { includedWhenUnset } from "./thread-inclusion";
import { githubOwnsResolution } from "./thread-resolution";

export const REVIEW_COMPOSER_LABEL =
  "Add a comment or ask a question about this change";

export type CommentThread = {
  /** `delivery` is set while the root is this browser's copy of a post. */
  root: ThreadMessage;
  replies: ThreadMessage[];
  kind: ThreadView["kind"];
  state: ThreadView["state"];
  linkedTaskId?: string;
  researcherRun?: ResearcherRun;
  converted?: ThreadView["converted"];
  readyToTask: boolean;
  included: boolean;
};

export function isQuestionThread(thread: { kind: ThreadView["kind"] }): boolean {
  return thread.kind === "question";
}

/**
 * Unanchored local notes with no replies render as a single message.
 * A GitHub-mirrored root stays a thread so a local reply remains available.
 */
export function isPlainNote(thread: CommentThread): boolean {
  return (
    !isQuestionThread(thread) &&
    thread.converted === undefined &&
    thread.root.anchor === undefined &&
    thread.replies.length === 0 &&
    thread.root.source === undefined
  );
}

export function threadStateActions(
  thread: CommentThread,
  post: (event: ThreadEventRequest["event"]) => void,
): {
  onResolve?: () => void;
  onUnresolve?: () => void;
  onDismiss?: () => void;
  onReopen?: () => void;
  onConvert?: () => void;
} {
  if (isQuestionThread(thread)) {
    return {
      onDismiss: () => post("dismissed"),
      onReopen: () => post("reopened"),
      onConvert: () => post("converted"),
    };
  }
  if (githubOwnsResolution(thread.root)) return {};
  return {
    onResolve: () => post("resolved"),
    onUnresolve: () => post("unresolved"),
  };
}

/** What `CommentThread` renders for an open, unlinked review thread. */
export type ThreadInclusionControl = {
  included: boolean;
  pending: boolean;
  onToggle: () => void;
};

/** Inclusion control for an open, unlinked review thread. Absent otherwise. */
export function threadInclusionControl(
  thread: CommentThread,
  post: (event: ThreadEventRequest["event"]) => void,
  pending: { isPending: boolean; event?: ThreadEventRequest["event"] },
): ThreadInclusionControl | undefined {
  if (!thread.readyToTask) return undefined;
  return {
    included: thread.included,
    pending:
      pending.isPending &&
      pending.event !== undefined &&
      isInclusionThreadEvent(pending.event),
    onToggle: () => post(thread.included ? "excluded" : "included"),
  };
}

function rootKind(root: CommentMessage): ThreadView["kind"] {
  return root.kind === "question" ? "question" : "review";
}

/**
 * A thread this browser is posting: open, not yet taskable, and a question
 * reads as its researcher looking into it unless the post failed.
 */
function outboxThread(root: ThreadMessage, replies: ThreadMessage[]): CommentThread {
  const kind = rootKind(root);
  const looking = isQuestionThread({ kind }) && root.delivery?.status !== "failed";
  return {
    root,
    replies,
    kind,
    state: "open",
    ...(looking
      ? { researcherRun: { status: "running" as const, startedAt: root.at } }
      : {}),
    readyToTask: false,
    included: includedWhenUnset(root.source),
  };
}

export function groupCommentThreads(
  messages: ThreadMessage[],
  views: CommentThreadView[] = [],
): CommentThread[] {
  const roots = messages.filter((message) => !message.replyTo);
  const rootIds = new Set(roots.map((root) => root.id));
  const repliesByRoot = new Map<string, ThreadMessage[]>();
  const viewByRoot = new Map(views.map((view) => [view.rootId, view]));

  for (const message of messages) {
    if (!message.replyTo || !rootIds.has(message.replyTo)) continue;
    const list = repliesByRoot.get(message.replyTo) ?? [];
    list.push(message);
    repliesByRoot.set(message.replyTo, list);
  }

  return [...roots]
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((root): CommentThread => {
      const replies = repliesByRoot.get(root.id) ?? [];
      if (root.delivery) return outboxThread(root, replies);
      const view = viewByRoot.get(root.id);
      const state = view?.state ?? "open";
      const kind = view?.kind ?? rootKind(root);
      const linkedTaskId = view?.linkedTaskId;
      const researcherRun = view?.researcherRun;
      const converted = view?.converted;
      return {
        root,
        replies,
        kind,
        state,
        ...(linkedTaskId ? { linkedTaskId } : {}),
        ...(researcherRun ? { researcherRun } : {}),
        ...(converted ? { converted } : {}),
        readyToTask: view?.readyToTask ?? !isQuestionThread({ kind }),
        included: view?.included ?? includedWhenUnset(root.source),
      };
    });
}

export function selectAnchoredThreads(
  threads: CommentThread[],
  path: string,
  side: "old" | "new",
): Map<number, CommentThread[]> {
  const byLine = new Map<number, CommentThread[]>();
  for (const thread of threads) {
    const anchor = thread.root.anchor;
    if (!anchor || !isLineAnchor(anchor) || anchor.path !== path || anchor.side !== side) {
      continue;
    }
    const list = byLine.get(anchor.line) ?? [];
    list.push(thread);
    byLine.set(anchor.line, list);
  }
  return byLine;
}

export function formatAnchorLineLabel(anchor: {
  line: number;
  startLine?: number;
}): string {
  if (anchor.startLine === undefined || anchor.startLine === anchor.line) {
    return `line ${anchor.line}`;
  }
  const start = Math.min(anchor.startLine, anchor.line);
  const end = Math.max(anchor.startLine, anchor.line);
  return `lines ${start}-${end}`;
}

export type CommentThreadsResult = {
  threads: CommentThread[];
  problems: Problem[];
  /** False until the comments query has data, including an empty log. */
  loaded: boolean;
};
