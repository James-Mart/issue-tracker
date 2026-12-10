import type { CommitSyncCheck, ConversationMeta, Issue } from "../schemas.js";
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
import { readOutlineDraft } from "./outline-draft-store.js";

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

const ACTIVE_COMMIT_SYNC_STATUSES = new Set<CommitSyncCheck["status"]>([
  "checking",
  "waiting",
  "reconciling",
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
        submission.outlineCheck.status !== "settled"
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

async function startEffortOutlineCheckSession(input: {
  effortId: string;
  session: EffortCheckSession;
  exclude?: ActiveOutlineCheckExclude;
  pendingDraftMessage: string;
  recordConversation: (conversationId: string) => void | Promise<void>;
  sessions: ConversationMessageSessions;
}): Promise<void> {
  if (readOutlineDraft(input.effortId) !== undefined) {
    throw new IssueError("conflict", input.pendingDraftMessage);
  }
  const activeConflict = activeOutlineCheckOnEffort(
    input.effortId,
    readAll().issues,
    input.exclude,
  );
  if (activeConflict) {
    throw new IssueError("conflict", activeConflict);
  }
  await startRecordedSession(
    await createEffortCheckSession(input.effortId, input.session, input.sessions),
    input.recordConversation,
    input.sessions,
  );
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
 * Resume an idle, unarchived check conversation with
 * {@link OUTLINE_CHECK_RESUME_PROMPT}, or open a new Outline check session on
 * the Effort's decomposition channel. Enforces Effort-wide active-check
 * exclusivity in both paths, and pending-draft exclusivity when opening a new
 * session.
 */
export async function resumeOrStartEffortOutlineCheckSession(input: {
  effortId: string;
  conversationId?: string;
  session: EffortCheckSession;
  exclude?: ActiveOutlineCheckExclude;
  pendingDraftMessage: string;
  recordConversation: (conversationId: string) => void | Promise<void>;
  sessions: ConversationMessageSessions;
}): Promise<void> {
  if (
    input.conversationId !== undefined &&
    canResumeCheckConversation(input.conversationId)
  ) {
    const activeConflict = activeOutlineCheckOnEffort(
      input.effortId,
      readAll().issues,
      input.exclude,
    );
    if (activeConflict) {
      throw new IssueError("conflict", activeConflict);
    }
    const resumed = await startIdleConversationTurn(
      input.conversationId,
      OUTLINE_CHECK_RESUME_PROMPT,
      input.sessions,
    );
    if (!resumed.ok) throw new Error(resumed.message);
    return;
  }
  await startEffortOutlineCheckSession(input);
}
