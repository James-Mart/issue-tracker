import type { Issue } from "../schemas.js";
import { latestOutlineVersion } from "./effort-outline.js";
import {
  OUTLINE_CHECK_VERDICTS,
  type OutlineCheck,
  type OutlineCheckVerdict,
  type ReviewRecordView,
  type ReviewSubmission,
} from "../schemas/review.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { readConversationMeta, type BusyLookup } from "./conversations.js";
import { IssueError } from "./errors.js";
import { readAll, readReviewOrThrow } from "./issues.js";
import {
  isNextQueuedOutlineCheck,
  newOutlineCheckStatus,
  promoteQueuedCheck,
} from "./outline-check-queue.js";
import {
  OUTLINE_CHECK_RESUME_PROMPT,
  resumeOrStartEffortOutlineCheckSession,
} from "./outline-check-session.js";
import {
  isOutlineDraftOwnedByReviewSubmission,
  readOutlineDraft,
} from "./outline-draft-store.js";
import {
  removePendingDraftForNotNow,
  saveOutlineDraftVersion,
} from "./outline-draft.js";
import { patchStoredSubmission, readReviewView, updateStoredReview } from "./reviews.js";

export { OUTLINE_CHECK_RESUME_PROMPT, OUTLINE_CHECK_VERDICTS, type OutlineCheckVerdict };

type CheckedSubmission = ReviewSubmission & { outlineCheck: OutlineCheck };

/**
 * The check a new submission starts with when its Story covers a version of
 * its Effort's outline. `outline` names that Effort; `status` is `queued`
 * behind a busy Effort or earlier queued check, otherwise `checking`.
 */
export function initialOutlineCheck(
  story: Issue,
  issues: readonly Issue[],
  busy: BusyLookup,
  now: string,
): OutlineCheck | undefined {
  if (story.kind !== "story" || story.coversOutlineVersion === undefined) return undefined;
  const root = issues.find((issue) => issue.id === story.partOf);
  if (root?.kind !== "root") return undefined;
  return {
    outline: root.effort,
    ...newOutlineCheckStatus(root.effort, issues, busy, now),
  };
}

/**
 * Next `outlineCheck` state when a failed or incomplete submission returns to
 * `tasking`. A `waiting` or `settled` check keeps its phase; a `checking` or
 * `queued` check runs now when it already owns the Effort's pending draft or
 * the Effort is free, and queues behind a busy Effort otherwise.
 */
export function retryOutlineCheckForSubmission(
  reviewId: string,
  submission: ReviewSubmission,
  issues: readonly Issue[],
  busy: BusyLookup,
  now: string,
  claimedEfforts: Set<string>,
): OutlineCheck | undefined {
  const check = submission.outlineCheck;
  if (!check || check.status === "settled" || check.status === "waiting") {
    return check;
  }
  if (
    isOutlineDraftOwnedByReviewSubmission(
      readOutlineDraft(check.outline),
      reviewId,
      submission.id,
    )
  ) {
    claimedEfforts.add(check.outline);
    return promoteQueuedCheck(check);
  }
  const queuedAt = check.queuedAt ?? now;
  if (claimedEfforts.has(check.outline)) {
    return { ...check, status: "queued", queuedAt };
  }
  const next = newOutlineCheckStatus(check.outline, issues, busy, now);
  if (next.status === "queued") {
    return { ...check, status: "queued", queuedAt };
  }
  claimedEfforts.add(check.outline);
  return promoteQueuedCheck(check);
}

/**
 * Move a queued review outline check to `checking` while it is still the one
 * its Effort starts next. Returns the updated check when promoted, or
 * `undefined` when it is no longer startable.
 */
export function promoteQueuedReviewOutlineCheck(
  projectId: string,
  reviewId: string,
  submissionId: string,
  busy: BusyLookup,
): OutlineCheck | undefined {
  let promoted: OutlineCheck | undefined;
  updateStoredReview(projectId, reviewId, (current, _view, issues) => {
    const index = current.submissions.findIndex((item) => item.id === submissionId);
    if (index < 0) return current;
    const submission = current.submissions[index]!;
    const check = submission.outlineCheck;
    if (submission.status !== "tasking" || check?.status !== "queued") return current;
    if (
      !isNextQueuedOutlineCheck(
        check.outline,
        { kind: "review", reviewId, submissionId },
        issues,
        busy,
      )
    ) {
      return current;
    }
    const updated: OutlineCheck = promoteQueuedCheck(check);
    promoted = updated;
    const submissions = current.submissions.slice();
    submissions[index] = { ...submission, outlineCheck: updated };
    return { ...current, updatedAt: new Date().toISOString(), submissions };
  });
  return promoted;
}

/** True while the check still holds the tasker back. */
export function outlineCheckPending(
  submission: ReviewSubmission,
): submission is CheckedSubmission {
  return submission.outlineCheck !== undefined && submission.outlineCheck.status !== "settled";
}

/** Prompt lines naming the outline version the tasker stamps its Tasks with. */
export function outlineCheckTaskerLines(submission: ReviewSubmission): string[] {
  const check = submission.outlineCheck;
  if (check?.version === undefined) return [];
  return [`Effort: ${check.outline}`, `Version: ${check.version}`];
}

function patchOutlineCheck(
  projectId: string,
  reviewId: string,
  submissionId: string,
  patch: (check: OutlineCheck) => OutlineCheck,
): void {
  patchStoredSubmission(projectId, reviewId, submissionId, (stored) => ({
    ...stored,
    outlineCheck: patch(checkInProgress(stored)),
  }));
}

function checkInProgress(submission: ReviewSubmission): OutlineCheck {
  if (submission.status !== "tasking" || !submission.outlineCheck) {
    throw new IssueError(
      "validation",
      `submission "${submission.id}" has no outline check in progress`,
    );
  }
  return submission.outlineCheck;
}

/**
 * Re-enter the recorded check conversation on retry, or open a new check
 * session on the Effort's decomposition channel.
 */
export async function launchOutlineCheck(
  projectId: string,
  review: ReviewRecordView,
  storyId: string,
  submission: CheckedSubmission,
  threadIds: readonly string[],
  sessions: ConversationMessageSessions,
): Promise<void> {
  const check = submission.outlineCheck;
  await resumeOrStartEffortOutlineCheckSession({
    effortId: check.outline,
    conversationId: check.conversationId,
    session: {
      kind: "review",
      reviewId: review.id,
      submissionId: submission.id,
      storyId,
      threadIds,
    },
    exclude: { reviewSubmission: { reviewId: review.id, submissionId: submission.id } },
    recordConversation: (conversationId) => {
      patchOutlineCheck(projectId, review.id, submission.id, (current) => ({
        ...current,
        conversationId,
      }));
    },
    sessions,
  });
}

/** The tasking submission whose outline check runs in `conversationId`. */
export function findOutlineCheckRun(conversationId: string):
  | { projectId: string; review: ReviewRecordView; submission: CheckedSubmission }
  | undefined {
  const meta = readConversationMeta(conversationId);
  if (meta.outlineRole !== "check" || meta.issueId === undefined) return undefined;
  const issues = readAll().issues;
  for (const issue of issues) {
    if (issue.kind !== "review" || issue.partOf !== meta.projectId) continue;
    const submission = issue.submissions.find(
      (item): item is CheckedSubmission =>
        item.status === "tasking" &&
        item.outlineCheck?.outline === meta.issueId &&
        item.outlineCheck?.conversationId === conversationId,
    );
    if (!submission) continue;
    return {
      projectId: issue.partOf,
      review: readReviewView(issue.partOf, issue.id, issues),
      submission,
    };
  }
  return undefined;
}

function requirePhase(
  check: OutlineCheck,
  allowed: readonly OutlineCheck["status"][],
  verdict: OutlineCheckVerdict,
): void {
  if (!allowed.includes(check.status)) {
    throw new IssueError(
      "validation",
      `outline check is ${check.status}; "${verdict}" needs ${allowed.join(" or ")}`,
    );
  }
}

function requireCheck(
  reviewId: string,
  submissionId: string,
): { projectId: string; check: OutlineCheck } {
  const review = readReviewOrThrow(reviewId);
  const submission = review.submissions.find((item) => item.id === submissionId);
  if (!submission) {
    throw new IssueError("not_found", `unknown submission "${submissionId}"`);
  }
  return { projectId: review.partOf, check: checkInProgress(submission) };
}

/**
 * Record what the outline check decided. `unchanged` and `not-now` settle at
 * the current version; `yes` saves the pending draft as the next version and
 * settles there; `proposed` waits at the outline gate. The tasker starts when
 * the check's run ends settled.
 */
export async function recordOutlineCheckVerdict(
  reviewId: string,
  submissionId: string,
  verdict: OutlineCheckVerdict,
): Promise<OutlineCheck> {
  const { projectId, check } = requireCheck(reviewId, submissionId);
  const outlineId = check.outline;
  let next: OutlineCheck;
  if (verdict === "unchanged") {
    requirePhase(check, ["checking"], verdict);
    if (readOutlineDraft(outlineId) !== undefined) {
      throw new IssueError(
        "validation",
        `outline "${outlineId}" has a pending draft — record "proposed", or discard the draft`,
      );
    }
    next = settledAtVersion(check, latestOutlineVersion(outlineId));
  } else if (verdict === "proposed") {
    requirePhase(check, ["checking", "waiting"], verdict);
    if (readOutlineDraft(outlineId) === undefined) {
      throw new IssueError("validation", `outline "${outlineId}" has no pending draft`);
    }
    next = { ...check, status: "waiting" };
  } else if (verdict === "yes") {
    requirePhase(check, ["waiting"], verdict);
    next = { ...settledAtVersion(check, await saveOutlineDraftVersion(outlineId)), amended: true };
  } else {
    requirePhase(check, ["waiting"], verdict);
    await removePendingDraftForNotNow(outlineId);
    next = settledAtVersion(check, latestOutlineVersion(outlineId));
  }
  patchOutlineCheck(projectId, reviewId, submissionId, (current) => {
    if (current.status !== check.status) {
      throw new IssueError("conflict", "outline check changed while the verdict was recorded");
    }
    return next;
  });
  return next;
}

/** Stdout line for an outline-check verdict (`settled <version>` once settled). */
export function formatOutlineCheckVerdict(check: { status: string; version?: number }): string {
  return check.status === "settled" ? `settled ${check.version}` : check.status;
}

function settledAtVersion(check: OutlineCheck, version: number): OutlineCheck {
  return { ...check, status: "settled", version };
}
