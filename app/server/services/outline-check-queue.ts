import type { CommitSyncCheck, Issue } from "../schemas.js";
import { channelRunIsBusy, type BusyLookup } from "./conversations.js";
import { ACTIVE_COMMIT_SYNC_STATUSES } from "./outline-check-session.js";
import { readOutlineDraft } from "./outline-draft-store.js";

type Story = Extract<Issue, { kind: "story" }>;
type QueuedStory = Story & { commitSyncCheck: CommitSyncCheck & { queuedAt: string } };

/** Commit-sync statuses that hold the Effort: active, or failed until retried or dismissed. */
const HOLDING_COMMIT_SYNC_STATUSES = new Set<CommitSyncCheck["status"]>([
  ...ACTIVE_COMMIT_SYNC_STATUSES,
  "failed",
]);

/**
 * Whether `effortId` holds an outline check or draft that later checks queue
 * behind: a pending draft, a commit-sync check that is checking, waiting,
 * reconciling, or failed, or a tasking review submission whose outline check
 * is unsettled or amended by Yes. An amended check's reconciler starts once
 * tasking is done and is held by its live run.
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
        (submission.outlineCheck.status !== "settled" || submission.outlineCheck.amended === true),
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

/** Stories whose commit-sync check is queued on `effortId`, oldest `queuedAt` first. */
function queuedCommitSyncChecks(effortId: string, issues: readonly Issue[]): QueuedStory[] {
  return issues
    .filter(
      (issue): issue is QueuedStory =>
        issue.kind === "story" &&
        issue.commitSyncCheck?.outline === effortId &&
        issue.commitSyncCheck.status === "queued",
    )
    .sort(
      (a, b) =>
        a.commitSyncCheck.queuedAt.localeCompare(b.commitSyncCheck.queuedAt) ||
        a.id.localeCompare(b.id),
    );
}

/**
 * The status a new commit-sync check on `effortId` records: `queued` at `now`
 * behind a busy Effort or an earlier queued check, otherwise `checking`.
 */
export function newCommitSyncCheckStatus(
  effortId: string,
  issues: readonly Issue[],
  busy: BusyLookup,
  now: string,
): { status: "queued"; queuedAt: string } | { status: "checking" } {
  if (effortIsBusy(effortId, issues, busy) || queuedCommitSyncChecks(effortId, issues).length > 0) {
    return { status: "queued", queuedAt: now };
  }
  return { status: "checking" };
}

/** The Story whose queued check `effortId` starts next, or `undefined` while it is busy. */
export function nextQueuedCommitSyncCheck(
  effortId: string,
  issues: readonly Issue[],
  busy: BusyLookup,
): Story | undefined {
  if (effortIsBusy(effortId, issues, busy)) return undefined;
  return queuedCommitSyncChecks(effortId, issues)[0];
}

/** For each Effort with a queued commit-sync check and nothing busy, the check it starts next. */
export function startableQueuedCommitSyncChecks(
  issues: readonly Issue[],
  busy: BusyLookup,
): Story[] {
  const efforts = new Set<string>();
  for (const issue of issues) {
    if (issue.kind === "story" && issue.commitSyncCheck?.status === "queued") {
      efforts.add(issue.commitSyncCheck.outline);
    }
  }
  return [...efforts].flatMap((effortId) => nextQueuedCommitSyncCheck(effortId, issues, busy) ?? []);
}
