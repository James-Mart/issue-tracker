import type {
  CommitSyncCheck,
  ConversationMeta,
  Issue,
  OutlineCheck,
  OutlinePendingDraft,
} from "../schemas.js";
import type { AgentRunStatus } from "./agent-sdk.js";
import {
  startIdleConversationTurn,
  type ConversationMessageSessions,
} from "./conversation-message.js";
import {
  deleteConversation,
  readConversationMeta,
  startFirstPrompt,
  type FirstPrompt,
} from "./conversations.js";
import {
  createEffortCheckSession,
  type EffortCheckSession,
} from "./effort-placement-session.js";
import { IssueError } from "./errors.js";
import { readAll } from "./issues.js";
import {
  isOutlineDraftOwnedByReviewSubmission,
  isOutlineDraftOwnedByStory,
  readOutlineDraft,
} from "./outline-draft-store.js";

export const OUTLINE_CHECK_NO_VERDICT_ERROR =
  "outline check ended without a verdict";

/** Sent when resuming a check conversation that stopped before it settled. */
export const OUTLINE_CHECK_RESUME_PROMPT =
  "The outline check stopped before it settled. Continue it from where it stopped.";

export type RunOutcome = {
  status: AgentRunStatus;
  errorMessage?: string;
};

export function runOutcomeFailureReason(
  outcome: RunOutcome,
  run = "tasking run",
): string {
  const message = outcome.errorMessage?.trim();
  if (message) return message;
  return `${run} ${outcome.status}`;
}

export const ACTIVE_COMMIT_SYNC_STATUSES = new Set<CommitSyncCheck["status"]>([
  "checking",
  "waiting",
  "reconciling",
]);

export const ACTIVE_REVIEW_OUTLINE_CHECK_STATUSES = new Set<OutlineCheck["status"]>([
  "checking",
  "waiting",
]);

export type ActiveOutlineCheckExclude = {
  storyId?: string;
  reviewSubmission?: { reviewId: string; submissionId: string };
};

/**
 * Conflict reason when `effortId` already has an active outline check (either
 * on another Story's `commitSyncCheck` or on a review submission's
 * `outlineCheck`), or `undefined` when none is active.
 */
export function activeOutlineCheckOnEffort(
  effortId: string,
  issues: readonly Issue[],
  exclude?: ActiveOutlineCheckExclude,
): string | undefined {
  for (const issue of issues) {
    if (issue.kind === "story") {
      if (issue.id === exclude?.storyId) continue;
      const check = issue.commitSyncCheck;
      if (
        check &&
        check.outline === effortId &&
        ACTIVE_COMMIT_SYNC_STATUSES.has(check.status)
      ) {
        return `outline "${effortId}" already has an active outline check on story "${issue.id}"`;
      }
      continue;
    }
    if (issue.kind !== "review") continue;
    for (const submission of issue.submissions) {
      if (
        exclude?.reviewSubmission &&
        issue.id === exclude.reviewSubmission.reviewId &&
        submission.id === exclude.reviewSubmission.submissionId
      ) {
        continue;
      }
      if (
        submission.status === "tasking" &&
        submission.outlineCheck?.outline === effortId &&
        (ACTIVE_REVIEW_OUTLINE_CHECK_STATUSES.has(submission.outlineCheck.status) ||
          submission.outlineCheck.amended === true)
      ) {
        return `outline "${effortId}" already has an active outline check on review "${issue.id}"`;
      }
    }
  }
  return undefined;
}

function canResumeCheckConversation(conversationId: string): boolean {
  try {
    return !readConversationMeta(conversationId).archived;
  } catch (error) {
    if (error instanceof IssueError && error.code === "not_found") {
      return false;
    }
    throw error;
  }
}

function draftOwnedByExclude(
  draft: OutlinePendingDraft,
  exclude: ActiveOutlineCheckExclude | undefined,
): boolean {
  if (!exclude) return false;
  if ("story" in draft) {
    return (
      exclude.storyId !== undefined &&
      isOutlineDraftOwnedByStory(draft, exclude.storyId)
    );
  }
  return (
    exclude.reviewSubmission !== undefined &&
    isOutlineDraftOwnedByReviewSubmission(
      draft,
      exclude.reviewSubmission.reviewId,
      exclude.reviewSubmission.submissionId,
    )
  );
}

function assertEffortCheckExclusive(
  effortId: string,
  exclude: ActiveOutlineCheckExclude | undefined,
): void {
  const draft = readOutlineDraft(effortId);
  if (draft !== undefined && !draftOwnedByExclude(draft, exclude)) {
    throw new IssueError("conflict", `outline "${effortId}" already has a pending draft`);
  }
  const activeConflict = activeOutlineCheckOnEffort(
    effortId,
    readAll().issues,
    exclude,
  );
  if (activeConflict) {
    throw new IssueError("conflict", activeConflict);
  }
}

/**
 * Start a created session's first turn once `record` has stored its id, so
 * the run's end finds that record however soon it comes. When `record`
 * throws, the session is deleted without starting.
 */
export async function startRecordedSession(
  created: { meta: ConversationMeta; firstPrompt: FirstPrompt },
  record: (conversationId: string) => void | Promise<void>,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const { meta, firstPrompt } = created;
  try {
    await record(meta.id);
  } catch (err) {
    firstPrompt.claim.release();
    await deleteConversation(meta.id);
    throw err;
  }
  const started = await startFirstPrompt(meta.id, firstPrompt, sessions);
  if (!started.ok) throw new Error(started.message);
}

/**
 * Resume an idle, unarchived check conversation with `resumePrompt`
 * ({@link OUTLINE_CHECK_RESUME_PROMPT} when omitted), or open a new Outline
 * check session on the Effort's decomposition channel. Enforces Effort-wide
 * active-check and pending-draft exclusivity against other checks in both
 * paths.
 */
export async function resumeOrStartEffortOutlineCheckSession(input: {
  effortId: string;
  conversationId?: string;
  resumePrompt?: string;
  session: EffortCheckSession;
  exclude?: ActiveOutlineCheckExclude;
  recordConversation: (conversationId: string) => void | Promise<void>;
  sessions: ConversationMessageSessions;
}): Promise<void> {
  assertEffortCheckExclusive(input.effortId, input.exclude);
  if (
    input.conversationId !== undefined &&
    canResumeCheckConversation(input.conversationId)
  ) {
    const resumed = await startIdleConversationTurn(
      input.conversationId,
      input.resumePrompt ?? OUTLINE_CHECK_RESUME_PROMPT,
      input.sessions,
    );
    if (!resumed.ok) throw new Error(resumed.message);
    return;
  }
  await startRecordedSession(
    await createEffortCheckSession(input.effortId, input.session, input.sessions),
    input.recordConversation,
    input.sessions,
  );
}
