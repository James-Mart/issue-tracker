import {
  INCLUSION_EVENT_TAKES_NO_BODY,
  isInclusionThreadEvent,
  THREAD_EVENT_PAYLOADS,
  type Comment,
  type ThreadEvent,
  type ThreadEventName,
  type ThreadView,
} from "../schemas.js";
import { IssueError } from "./errors.js";
import {
  appendCommentLogRecords,
  buildStoredComment,
  linkableTaskStatuses,
  readAll,
  readIssueOrThrow,
  readReviewOrThrow,
  serialize,
} from "./issues.js";
import { readCommentLog } from "./comment-log.js";
import { reevaluateReviewSubmissions } from "./review-tasking.js";
import { requireReviewStory } from "./reviews.js";
import { deriveThreadViews, foldCommentPublications } from "./thread-state.js";
import { githubOwnsResolution } from "../../src/features/issues/lib/thread-resolution.js";

export const HUMAN_ONLY_RESOLUTION =
  "only a human can resolve or unresolve a review thread";
export const GITHUB_OWNS_RESOLUTION =
  "this thread is on GitHub; resolve or unresolve it there";
export const HUMAN_ONLY_QUESTION_EVENT =
  "only a human can dismiss or reopen a question thread";
export const HUMAN_ONLY_CONVERT =
  "only a human can convert a question to a review comment";
export const CONVERT_REQUIRES_OPEN_QUESTION =
  "convert applies only to an open question thread";
export const QUESTION_EVENT_ON_REVIEW =
  "dismiss and reopen apply only to a question thread";
export const REVIEW_EVENT_ON_QUESTION =
  "resolve and unresolve apply only to a review thread";
export const RESEARCHER_ON_REVIEW =
  "a researcher session applies only to a question thread";
export const INCLUSION_REQUIRES_OPEN_UNLINKED_REVIEW =
  "inclusion applies only to an open, unlinked review thread";

export type AppendThreadEventInput = {
  event: ThreadEventName;
  taskId?: string;
  conversationId?: string;
  /** The session replaces an archived or unreadable researcher conversation. */
  recovered?: true;
  by: { role: string; name?: string };
  body?: string;
};

export type AppendThreadEventResult = {
  event: ThreadEvent;
  reply?: Comment;
  thread: ThreadView;
};

function author(by: AppendThreadEventInput["by"]): { role: string; name?: string } {
  return {
    role: by.role,
    ...(by.name !== undefined ? { name: by.name } : {}),
  };
}

function assertLinkedTask(storyId: string, taskId: string): void {
  const task = readIssueOrThrow(taskId);
  if (task.kind !== "task" || task.partOf !== storyId) {
    throw new IssueError(
      "validation",
      `task "${taskId}" is not under story "${storyId}"`,
    );
  }
}

export function findThreadRoot(messages: Comment[], threadId: string): Comment {
  const root = messages.find((message) => message.id === threadId);
  if (!root || root.replyTo) {
    throw new IssueError("validation", `thread "${threadId}" is not a thread root`);
  }
  return root;
}

function assertActor(input: AppendThreadEventInput): void {
  if (isInclusionThreadEvent(input.event)) {
    if (input.body !== undefined) {
      throw new IssueError("validation", INCLUSION_EVENT_TAKES_NO_BODY);
    }
    return;
  }
  const payload = THREAD_EVENT_PAYLOADS.find(({ event }) => event === input.event);
  if (payload) {
    if (!input[payload.field]) {
      throw new IssueError(
        "validation",
        `${payload.event} event requires ${payload.field}`,
      );
    }
    return;
  }
  if (input.event === "dismissed" || input.event === "reopened") {
    if (input.by.role !== "human") {
      throw new IssueError("validation", HUMAN_ONLY_QUESTION_EVENT);
    }
    return;
  }
  if (input.event === "converted") {
    if (input.by.role !== "human") {
      throw new IssueError("validation", HUMAN_ONLY_CONVERT);
    }
    return;
  }
  if (input.by.role !== "human") {
    throw new IssueError("validation", HUMAN_ONLY_RESOLUTION);
  }
}

/**
 * Append a thread event, and a reply when `body` is set, in one write.
 * Humans may resolve or unresolve a review thread, with or without a reply,
 * dismiss or reopen a question thread, and convert an open question into a
 * review thread. No other role resolves or unresolves, and nobody does on a
 * thread GitHub owns — the PR comment mirror records GitHub's state there.
 * `researcher-session` is server-recorded when a question
 * thread's researcher conversation starts. A converted thread keeps its
 * comments and follows the review rules. Callers record inclusion through
 * `setThreadInclusion`, which appends `included` or `excluded` here.
 * Threads with events live on a review.
 */
export function appendThreadEvent(
  reviewId: string,
  threadId: string,
  input: AppendThreadEventInput & { body: string },
): Promise<AppendThreadEventResult & { reply: Comment }>;
export function appendThreadEvent(
  reviewId: string,
  threadId: string,
  input: AppendThreadEventInput,
): Promise<AppendThreadEventResult>;
export function appendThreadEvent(
  reviewId: string,
  threadId: string,
  input: AppendThreadEventInput,
): Promise<AppendThreadEventResult> {
  return serialize(() => {
    const review = readReviewOrThrow(reviewId);
    assertActor(input);
    if (input.event === "linked") {
      assertLinkedTask(requireReviewStory(review), input.taskId!);
    }

    const { issues } = readAll();
    const taskStatusById = linkableTaskStatuses(review, issues);
    const split = readCommentLog(reviewId);
    const root = findThreadRoot(split.messages, threadId);
    if (
      (input.event === "resolved" || input.event === "unresolved") &&
      githubOwnsResolution(
        foldCommentPublications(reviewId, [root], split.publications).messages[0]!,
      )
    ) {
      throw new IssueError("validation", GITHUB_OWNS_RESOLUTION);
    }
    const prior = deriveThreadViews(
      reviewId,
      split.messages,
      split.events,
      taskStatusById,
    ).threads.find((view) => view.rootId === threadId);
    if (!prior) {
      throw new IssueError("validation", `thread "${threadId}" is not a thread root`);
    }
    const kind = prior.kind;
    if (input.event === "converted") {
      if (kind !== "question" || prior.state !== "open") {
        throw new IssueError("validation", CONVERT_REQUIRES_OPEN_QUESTION);
      }
    }
    if (
      (input.event === "dismissed" || input.event === "reopened") &&
      kind !== "question"
    ) {
      throw new IssueError("validation", QUESTION_EVENT_ON_REVIEW);
    }
    if (
      (input.event === "resolved" || input.event === "unresolved") &&
      kind === "question"
    ) {
      throw new IssueError("validation", REVIEW_EVENT_ON_QUESTION);
    }
    if (input.event === "researcher-session" && kind !== "question") {
      throw new IssueError("validation", RESEARCHER_ON_REVIEW);
    }
    if (isInclusionThreadEvent(input.event) && !prior.readyToTask) {
      throw new IssueError("validation", INCLUSION_REQUIRES_OPEN_UNLINKED_REVIEW);
    }

    const records: unknown[] = [];
    let reply: Comment | undefined;
    if (input.body !== undefined) {
      reply = buildStoredComment(
        reviewId,
        {
          ...author(input.by),
          body: input.body,
          replyTo: threadId,
        },
        split.messages,
      );
      records.push(reply);
    }

    const event: ThreadEvent = {
      type: "thread-event",
      threadId,
      event: input.event,
      ...(input.event === "linked" ? { taskId: input.taskId } : {}),
      ...(input.event === "researcher-session"
        ? {
            conversationId: input.conversationId,
            ...(input.recovered ? { recovered: true as const } : {}),
          }
        : {}),
      by: author(input.by),
      at: new Date().toISOString(),
    };
    records.push(event);
    appendCommentLogRecords(reviewId, records);
    if (
      input.event === "resolved" ||
      input.event === "unresolved" ||
      input.event === "linked"
    ) {
      reevaluateReviewSubmissions(reviewId, threadId);
    }

    const messages = reply ? [...split.messages, reply] : split.messages;
    const events = [...split.events, event];
    const thread = deriveThreadViews(
      reviewId,
      messages,
      events,
      taskStatusById,
    ).threads.find((view) => view.rootId === threadId)!;
    return reply ? { event, reply, thread } : { event, thread };
  });
}

/**
 * Record whether an open, unlinked review thread goes out with the next
 * submission. The latest `included` or `excluded` event wins. Question,
 * task-linked, and non-open threads are refused.
 */
export function setThreadInclusion(
  reviewId: string,
  threadId: string,
  included: boolean,
  by: { role: string; name?: string },
): Promise<AppendThreadEventResult> {
  return appendThreadEvent(reviewId, threadId, {
    event: included ? "included" : "excluded",
    by,
  });
}
