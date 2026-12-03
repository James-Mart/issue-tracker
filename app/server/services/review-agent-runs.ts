import type { ConversationMeta } from "../schemas.js";
import type {
  ReviewAgentRun,
  ReviewAgentRunStatus,
  ReviewCodeReview,
  ReviewSubmissionView,
  StandardsAssessment,
} from "../schemas/review.js";
import {
  CODE_REVIEWER_ROLE,
  codeReviewFindingCounts,
  isCodeReviewStarting,
} from "./code-review-runs.js";
import { readCommentLog } from "./comment-log.js";
import {
  conversationExists,
  listConversations,
  readConversation,
} from "./conversations.js";
import { lastTurnFromTranscript } from "./last-turn.js";
import { isRunLive, runLiveMarkerExists } from "./run-live.js";
import {
  researcherSessionsForReview,
  REVIEW_QUESTION_ROLE,
} from "./researcher-runs.js";
import { REVIEW_TASKER_ROLE, taskerAgentRunStatus } from "./review-tasking.js";
import {
  STANDARDS_ASSESSOR_ROLE,
  standardsAgentRunStatus,
} from "./review-standards.js";
import { readReviewView } from "./reviews.js";
import { commentsFromLog } from "./thread-state.js";

/**
 * First line of the question, which is the excerpt the Agents card names.
 * A blank line is absent rather than an empty string.
 */
export function questionExcerpt(body: string): string | undefined {
  const line = body.trim().split("\n")[0]?.trim() ?? "";
  return line.length > 0 ? line : undefined;
}

function withEnd(
  status: ReviewAgentRunStatus,
  updatedAt: string,
): { status: ReviewAgentRunStatus; endedAt?: string } {
  if (status === "running" || status === "unknown") return { status };
  return { status, endedAt: updatedAt };
}

type SettledLifecycle = {
  status: Exclude<ReviewAgentRunStatus, "unknown">;
  endedAt?: string;
};

function settledFromTranscript(meta: ConversationMeta): SettledLifecycle {
  if (isRunLive(meta.id)) return { status: "running" };
  if (runLiveMarkerExists(meta.id)) {
    return { status: "error", endedAt: meta.updatedAt };
  }
  const last = lastTurnFromTranscript(readConversation(meta.id).transcript);
  const failed = last?.end === "failed" || last?.end === "cancelled";
  return { status: failed ? "error" : "completed", endedAt: meta.updatedAt };
}

function baseRun(
  meta: ConversationMeta,
  role: string,
  lifecycle: { status: ReviewAgentRunStatus; endedAt?: string },
): ReviewAgentRun {
  return {
    conversationId: meta.id,
    role,
    model: meta.model,
    startedAt: meta.createdAt,
    ...lifecycle,
  };
}

type RoleConversation = ConversationMeta & { role: string };

/** Top-level conversations on the review's channel that carry a role. */
function reviewRoleConversations(reviewId: string): RoleConversation[] {
  return listConversations().filter(
    (meta): meta is RoleConversation =>
      meta.issueId === reviewId &&
      meta.channel === "review" &&
      Boolean(meta.role) &&
      conversationExists(meta.id),
  );
}

/** A code reviewer run reads as running from its launch, before its first turn is live. */
function codeReviewLifecycle(meta: ConversationMeta): SettledLifecycle {
  return isCodeReviewStarting(meta.id) ? { status: "running" } : settledFromTranscript(meta);
}

/** True when `reviewId` has a code reviewer conversation that is starting or live. */
export function hasRunningCodeReviewConversation(reviewId: string): boolean {
  return reviewRoleConversations(reviewId).some(
    (meta) =>
      meta.role === CODE_REVIEWER_ROLE &&
      (isCodeReviewStarting(meta.id) || isRunLive(meta.id)),
  );
}

function compareLatestCodeReview(
  a: { meta: RoleConversation; lifecycle: SettledLifecycle },
  b: { meta: RoleConversation; lifecycle: SettledLifecycle },
): number {
  return (
    Number(a.lifecycle.status === "running") -
      Number(b.lifecycle.status === "running") ||
    a.meta.createdAt.localeCompare(b.meta.createdAt) ||
    a.meta.updatedAt.localeCompare(b.meta.updatedAt) ||
    a.meta.id.localeCompare(b.meta.id)
  );
}

/** The review's most recently started code reviewer run, when it has one. */
export function latestCodeReview(reviewId: string): ReviewCodeReview | undefined {
  let latest: { meta: RoleConversation; lifecycle: SettledLifecycle } | undefined;
  for (const meta of reviewRoleConversations(reviewId)) {
    if (meta.role !== CODE_REVIEWER_ROLE) continue;
    const candidate = { meta, lifecycle: codeReviewLifecycle(meta) };
    if (!latest || compareLatestCodeReview(candidate, latest) > 0) latest = candidate;
  }
  if (!latest) return undefined;
  const { status, endedAt } = latest.lifecycle;
  const findingCounts = codeReviewFindingCounts(readCommentLog(reviewId).messages);
  return {
    conversationId: latest.meta.id,
    status: status === "error" ? "failed" : status,
    startedAt: latest.meta.createdAt,
    ...(endedAt ? { endedAt } : {}),
    findingCount: findingCounts.get(latest.meta.id) ?? 0,
  };
}

/**
 * Top-level review conversations, oldest first. A review-channel session with
 * no role is not a record. Nested delegates are not conversations. The
 * implementing coordinator is a different channel and is not a record.
 */
export function listReviewAgentRuns(
  projectId: string,
  reviewId: string,
): ReviewAgentRun[] {
  const submissions = readReviewView(projectId, reviewId).submissions;
  const taskerByConversation = new Map<
    string,
    { submission: ReviewSubmissionView; round: number }
  >();
  const assessorByConversation = new Map<
    string,
    { submission: ReviewSubmissionView; round: number; standards: StandardsAssessment }
  >();
  submissions.forEach((submission, index) => {
    const round = index + 1;
    if (submission.conversationId && !taskerByConversation.has(submission.conversationId)) {
      taskerByConversation.set(submission.conversationId, { submission, round });
    }
    const standards = submission.standards;
    if (
      standards?.conversationId &&
      !assessorByConversation.has(standards.conversationId)
    ) {
      assessorByConversation.set(standards.conversationId, {
        submission,
        round,
        standards,
      });
    }
  });

  const researcherByConversation = new Map(
    researcherSessionsForReview(reviewId).map((session) => [
      session.conversationId,
      session.threadId,
    ]),
  );
  const log = readCommentLog(reviewId);
  const commentBody = new Map(
    commentsFromLog(reviewId, log).messages.map((message) => [message.id, message.body]),
  );
  const findingCounts = codeReviewFindingCounts(log.messages);

  const runs: ReviewAgentRun[] = [];
  for (const meta of reviewRoleConversations(reviewId)) {
    if (meta.role === REVIEW_TASKER_ROLE) {
      const hit = taskerByConversation.get(meta.id);
      if (!hit) continue;
      const lifecycle = withEnd(
        taskerAgentRunStatus(isRunLive(meta.id), hit.submission.status),
        meta.updatedAt,
      );
      runs.push({
        ...baseRun(meta, meta.role, lifecycle),
        round: hit.round,
        submittedAt: hit.submission.at,
        submissionId: hit.submission.id,
        submittedEntry: hit.submission.status === "done",
      });
      continue;
    }

    if (meta.role === STANDARDS_ASSESSOR_ROLE) {
      const hit = assessorByConversation.get(meta.id);
      if (!hit) continue;
      const lifecycle = withEnd(
        standardsAgentRunStatus(isRunLive(meta.id), hit.standards.status),
        meta.updatedAt,
      );
      runs.push({
        ...baseRun(meta, meta.role, lifecycle),
        round: hit.round,
        submittedAt: hit.submission.at,
        submissionId: hit.submission.id,
      });
      continue;
    }

    if (meta.role === REVIEW_QUESTION_ROLE) {
      const threadId = researcherByConversation.get(meta.id);
      if (!threadId) continue;
      const excerpt = questionExcerpt(commentBody.get(threadId) ?? "");
      runs.push({
        ...baseRun(meta, meta.role, settledFromTranscript(meta)),
        threadId,
        ...(excerpt ? { questionExcerpt: excerpt } : {}),
      });
      continue;
    }

    if (meta.role === CODE_REVIEWER_ROLE) {
      runs.push({
        ...baseRun(meta, meta.role, codeReviewLifecycle(meta)),
        findingCount: findingCounts.get(meta.id) ?? 0,
      });
      continue;
    }

    runs.push(baseRun(meta, meta.role, settledFromTranscript(meta)));
  }

  runs.sort(
    (a, b) =>
      a.startedAt.localeCompare(b.startedAt) ||
      a.conversationId.localeCompare(b.conversationId),
  );
  return runs;
}
