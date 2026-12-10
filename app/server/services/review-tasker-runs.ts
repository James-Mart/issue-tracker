import type { AgentRun, ConversationMeta, Issue } from "../schemas.js";
import type { ReviewSubmission, ReviewSubmissionView } from "../schemas/review.js";
import { listConversations } from "./conversations.js";
import { readAll } from "./issues.js";
import { presentSubmissions } from "./review-submission-threads.js";
import { isRunLive } from "./run-live.js";

export const REVIEW_TASKER_ROLE = "issue-tracker-review-tasker";

const REVIEW_TASKER_DELEGATION_PREFIX = "review-tasker:";

export function reviewTaskerDelegationId(conversationId: string): string {
  return `${REVIEW_TASKER_DELEGATION_PREFIX}${conversationId}`;
}

export function conversationIdFromReviewTaskerDelegation(
  delegationId: string,
): string | undefined {
  if (!delegationId.startsWith(REVIEW_TASKER_DELEGATION_PREFIX)) return undefined;
  const conversationId = delegationId.slice(REVIEW_TASKER_DELEGATION_PREFIX.length);
  return conversationId.length > 0 ? conversationId : undefined;
}

export function taskerAgentRunStatus(
  live: boolean,
  status: ReviewSubmission["status"],
): AgentRun["status"] {
  if (live) return "running";
  if (status === "failed") return "error";
  if (status === "done" || status === "incomplete") return "completed";
  return "unknown";
}

function reviewTaskerAgentRun(
  meta: ConversationMeta,
  issueId: string,
  submission: ReviewSubmission,
): AgentRun {
  const status = taskerAgentRunStatus(isRunLive(meta.id), submission.status);
  return {
    delegationId: reviewTaskerDelegationId(meta.id),
    agentId: meta.agentId ?? meta.id,
    role: REVIEW_TASKER_ROLE,
    model: meta.model,
    issueId,
    parentCallId: meta.id,
    conversationId: meta.id,
    startedAt: meta.createdAt,
    status,
    ...((status === "completed" || status === "error")
      ? { endedAt: meta.updatedAt }
      : {}),
    isResume: false,
  };
}

/** Review conversations named by one of that review's submissions, with that submission. */
function taskerConversations(
  issueId: string,
  issues?: Issue[],
): { meta: ConversationMeta; submission: ReviewSubmissionView }[] {
  const graph = issues ?? readAll().issues;
  const review = graph.find((issue) => issue.id === issueId);
  if (review?.kind !== "review") return [];
  const submissions = presentSubmissions(review, graph);
  return listConversations().flatMap((meta) => {
    if (meta.issueId !== issueId || meta.channel !== "review") return [];
    const submission = submissions.find((item) => item.conversationId === meta.id);
    return submission ? [{ meta, submission }] : [];
  });
}

/** Every tasker conversation a submission started on the review. */
export function reviewTaskerConversationIds(
  reviewId: string,
  issues?: Issue[],
): string[] {
  return taskerConversations(reviewId, issues).map(({ meta }) => meta.id);
}

/** One agent run per tasker conversation a submission started on the review. */
export function reviewTaskerRunsForIssue(issueId: string, issues?: Issue[]): AgentRun[] {
  return taskerConversations(issueId, issues).map(({ meta, submission }) =>
    reviewTaskerAgentRun(meta, issueId, submission),
  );
}
