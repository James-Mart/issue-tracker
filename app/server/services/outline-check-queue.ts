import type { CommitSyncCheck, Issue } from "../schemas.js";
import { channelRunIsBusy, type BusyLookup } from "./conversations.js";
import { IssueError } from "./errors.js";
import {
  ACTIVE_COMMIT_SYNC_STATUSES,
  ACTIVE_REVIEW_OUTLINE_CHECK_STATUSES,
} from "./outline-check-session.js";
import { readOutlineDraft } from "./outline-draft-store.js";

export type QueuedOutlineCheck =
  | { kind: "commit-sync"; effortId: string; storyId: string; queuedAt: string }
  | {
      kind: "review";
      effortId: string;
      projectId: string;
      reviewId: string;
      submissionId: string;
      queuedAt: string;
    };

export type QueuedOutlineCheckTarget =
  | { kind: "commit-sync"; storyId: string }
  | { kind: "review"; reviewId: string; submissionId: string };

/** Commit-sync statuses that hold the Effort: active, or failed until retried or dismissed. */
const HOLDING_COMMIT_SYNC_STATUSES = new Set<CommitSyncCheck["status"]>([
  ...ACTIVE_COMMIT_SYNC_STATUSES,
  "failed",
]);

/** Coalesce concurrent launches under `key` into one in-flight run. */
export function runSingleFlight(
  inFlight: Map<string, Promise<void>>,
  key: string,
  run: () => Promise<void>,
): Promise<void> {
  const existing = inFlight.get(key);
  if (existing) return existing;

  const task = run();
  inFlight.set(key, task);
  return task.finally(() => {
    if (inFlight.get(key) === task) {
      inFlight.delete(key);
    }
  });
}

function requireQueuedAt(queuedAt: string | undefined, owner: string): string {
  if (queuedAt === undefined) {
    throw new IssueError(
      "validation",
      `queued outline check on ${owner} is missing queuedAt`,
    );
  }
  return queuedAt;
}

/**
 * Whether `effortId` holds an outline check or draft that later checks queue
 * behind: a pending draft, a commit-sync check that is checking, waiting,
 * reconciling, or failed, or a tasking review submission whose outline check
 * is checking, waiting, or amended by Yes. An amended check's reconciler
 * starts once tasking is done and is held by its live run.
 */
function effortHoldsOutlineCheck(effortId: string, issues: readonly Issue[]): boolean {
  if (readOutlineDraft(effortId) !== undefined) return true;
  return issues.some((issue) => {
    if (issue.kind === "story") {
      const check = issue.commitSyncCheck;
      return check?.outline === effortId && HOLDING_COMMIT_SYNC_STATUSES.has(check.status);
    }
    if (issue.kind !== "review") return false;
    return issue.submissions.some(
      (submission) =>
        submission.status === "tasking" &&
        submission.outlineCheck?.outline === effortId &&
        (ACTIVE_REVIEW_OUTLINE_CHECK_STATUSES.has(submission.outlineCheck.status) ||
          submission.outlineCheck.amended === true),
    );
  });
}

/**
 * Busy while the Effort holds a check or draft, or while a run is live where
 * a check session would open: its `decomposition` channel or an outline
 * channel sharing that channel's live run.
 */
function effortIsBusy(effortId: string, issues: readonly Issue[], busy: BusyLookup): boolean {
  return (
    effortHoldsOutlineCheck(effortId, issues) ||
    channelRunIsBusy(effortId, "decomposition", busy)
  );
}

function queuedCheckTieKey(check: QueuedOutlineCheck): string {
  return check.kind === "commit-sync"
    ? `commit-sync:${check.storyId}`
    : `review:${check.reviewId}:${check.submissionId}`;
}

/** Queued outline checks (commit-sync and review) on `effortId`, oldest `queuedAt` first. */
function queuedOutlineChecks(effortId: string, issues: readonly Issue[]): QueuedOutlineCheck[] {
  const queued: QueuedOutlineCheck[] = [];
  for (const issue of issues) {
    if (issue.kind === "story") {
      const check = issue.commitSyncCheck;
      if (check?.outline === effortId && check.status === "queued") {
        queued.push({
          kind: "commit-sync",
          effortId,
          storyId: issue.id,
          queuedAt: requireQueuedAt(check.queuedAt, `story "${issue.id}"`),
        });
      }
      continue;
    }
    if (issue.kind !== "review") continue;
    for (const submission of issue.submissions) {
      const check = submission.outlineCheck;
      if (
        submission.status === "tasking" &&
        check?.outline === effortId &&
        check.status === "queued"
      ) {
        queued.push({
          kind: "review",
          effortId,
          projectId: issue.partOf,
          reviewId: issue.id,
          submissionId: submission.id,
          queuedAt: requireQueuedAt(
            check.queuedAt,
            `review "${issue.id}" submission "${submission.id}"`,
          ),
        });
      }
    }
  }
  return queued.sort(
    (a, b) =>
      a.queuedAt.localeCompare(b.queuedAt) ||
      queuedCheckTieKey(a).localeCompare(queuedCheckTieKey(b)),
  );
}

/**
 * The status a new outline check on `effortId` records: `queued` at `now`
 * behind a busy Effort or an earlier queued check of either kind, otherwise
 * `checking`.
 */
export function newOutlineCheckStatus(
  effortId: string,
  issues: readonly Issue[],
  busy: BusyLookup,
  now: string,
): { status: "queued"; queuedAt: string } | { status: "checking" } {
  if (effortIsBusy(effortId, issues, busy) || queuedOutlineChecks(effortId, issues).length > 0) {
    return { status: "queued", queuedAt: now };
  }
  return { status: "checking" };
}

/** The queued check `effortId` starts next (of either kind), or `undefined` while it is busy. */
function nextQueuedOutlineCheck(
  effortId: string,
  issues: readonly Issue[],
  busy: BusyLookup,
): QueuedOutlineCheck | undefined {
  if (effortIsBusy(effortId, issues, busy)) return undefined;
  return queuedOutlineChecks(effortId, issues)[0];
}

/** Whether `target` is still the queued check `effortId` starts next. */
export function isNextQueuedOutlineCheck(
  effortId: string,
  target: QueuedOutlineCheckTarget,
  issues: readonly Issue[],
  busy: BusyLookup,
): boolean {
  const next = nextQueuedOutlineCheck(effortId, issues, busy);
  if (!next || next.kind !== target.kind) return false;
  if (next.kind === "commit-sync") {
    return target.kind === "commit-sync" && next.storyId === target.storyId;
  }
  return (
    target.kind === "review" &&
    next.reviewId === target.reviewId &&
    next.submissionId === target.submissionId
  );
}

/** Transition a queued check record to `checking`, clearing `queuedAt`. */
export function promoteQueuedCheck<T extends { status: string; queuedAt?: string }>(
  check: T,
): Omit<T, "queuedAt"> & { status: "checking" } {
  const { queuedAt: _started, ...base } = check;
  return { ...base, status: "checking" };
}

/** For each Effort with a queued outline check and nothing busy, the check it starts next. */
export function startableQueuedOutlineChecks(
  issues: readonly Issue[],
  busy: BusyLookup,
): QueuedOutlineCheck[] {
  const efforts = new Set<string>();
  for (const issue of issues) {
    if (issue.kind === "story" && issue.commitSyncCheck?.status === "queued") {
      efforts.add(issue.commitSyncCheck.outline);
      continue;
    }
    if (issue.kind !== "review") continue;
    for (const submission of issue.submissions) {
      if (submission.status === "tasking" && submission.outlineCheck?.status === "queued") {
        efforts.add(submission.outlineCheck.outline);
      }
    }
  }
  return [...efforts].flatMap((effortId) => nextQueuedOutlineCheck(effortId, issues, busy) ?? []);
}
