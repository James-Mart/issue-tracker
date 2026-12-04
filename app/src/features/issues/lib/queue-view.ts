import type { DerivedState, IssueRecord } from "@server/schemas";
import { isWorkRootFinished, rootReleasesImplementingSlot } from "./derived";
import { formatElapsedCompact } from "./format-relative-updated-at";

export type QueueStage = "parked" | "running" | "paused" | "waiting";

const QUEUE_BAND: Record<QueueStage, number> = {
  parked: 0,
  running: 1,
  paused: 2,
  waiting: 3,
};

type QueueItem = {
  issue: IssueRecord;
  state: DerivedState | undefined;
  queueStage?: QueueStage;
};

function isRunning(state: DerivedState | undefined): boolean {
  if (state?.implementingLive) return true;
  return state?.liveRun === true && state.implementingOpen !== true;
}

export function holdsImplementingSlot(
  issue: IssueRecord & { kind: "root" },
  state: DerivedState | undefined,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  if (rootReleasesImplementingSlot(issue, issues, derived)) return false;
  if (state?.implementingLive || state?.liveRun || state?.implementingOpen) {
    return true;
  }
  return Boolean(issue.workQueuedAt) && issue.needsAttention;
}

/**
 * Where a work root sits in its Project queue.
 * Parked is above the head and holds no slot. Running and paused hold a
 * slot while the root has a runnable Story; a root with nothing runnable holds
 * no slot. Waiting is queued and does not. Null when the root is not in the
 * queue.
 */
export function queueStage(
  issue: IssueRecord,
  state: DerivedState | undefined,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): QueueStage | null {
  if (issue.kind !== "root" || issue.archived) return null;
  if (isWorkRootFinished(issue, issues, derived)) return null;
  if (issue.workParkedAt) return "parked";

  const running = isRunning(state);
  const holdsSlot = holdsImplementingSlot(issue, state, issues, derived);
  const waiting = Boolean(issue.workQueuedAt) && !running && !holdsSlot;
  if (running) return "running";
  if (waiting) return "waiting";
  if (holdsSlot) return "paused";
  return null;
}

function queuePosition(issue: IssueRecord): number {
  if (issue.kind !== "root") return Number.MAX_SAFE_INTEGER;
  return issue.workQueuePosition ?? Number.MAX_SAFE_INTEGER;
}

function requireQueueStage(item: QueueItem): QueueStage {
  if (item.queueStage === undefined) {
    throw new Error(`queue item "${item.issue.id}" has no queue stage`);
  }
  return item.queueStage;
}

function parkedAt(issue: IssueRecord): string {
  if (issue.kind === "root" && issue.workParkedAt) {
    return issue.workParkedAt;
  }
  throw new Error(`parked queue item "${issue.id}" has no workParkedAt`);
}

/** Parked, then running, then paused, then waiting by `workQueuePosition`. */
export function compareQueueItems(a: QueueItem, b: QueueItem): number {
  const stageA = requireQueueStage(a);
  const stageB = requireQueueStage(b);
  const band = QUEUE_BAND[stageA] - QUEUE_BAND[stageB];
  if (band !== 0) return band;
  if (stageA === "parked") {
    const parked = parkedAt(a.issue).localeCompare(parkedAt(b.issue));
    if (parked !== 0) return parked;
    return a.issue.id.localeCompare(b.issue.id);
  }
  const position = queuePosition(a.issue) - queuePosition(b.issue);
  if (position !== 0) return position;
  return a.issue.id.localeCompare(b.issue.id);
}

/** Unlabeled elapsed time in queue (`12m`, `2h`). */
export function formatTimeInQueue(
  iso: string,
  nowMs: number = Date.now(),
): string {
  return formatElapsedCompact(iso, nowMs);
}
