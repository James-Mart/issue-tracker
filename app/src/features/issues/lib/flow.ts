import { hasAttention } from "@server/kind";
import type { DerivedState, IssueRecord } from "@server/schemas";
import { issuesById, projectIdOf } from "./build-tree";
import {
  isIssueComplete,
  isReadyToLandStory,
  rootEveryUnmergedStoryReadyToLand,
  rootHasActivelyImplementingStory,
  rootHasRunnableStory,
  rootStories,
  workRootPlanIsFinal,
} from "./derived";
import {
  compareQueueItems,
  holdsImplementingSlot,
  queueStage,
  type QueueStage,
} from "./queue-view";
import type { RailNodeState } from "./rail-state";

export type { RailNodeState };

type RootRecord = Extract<IssueRecord, { kind: "root" }>;
type StoryRecord = Extract<IssueRecord, { kind: "story" }>;

export type FlowItem = {
  issue: IssueRecord;
  state: DerivedState | undefined;
  /** Set on queue rows. Other buckets leave it unset. */
  queueStage?: QueueStage;
};

type QueueWorkFlowItem = FlowItem & { issue: RootRecord };

function isQueueWorkRoot(item: FlowItem): item is QueueWorkFlowItem {
  return item.issue.kind === "root";
}

/** Running queue row: a slot-holding root with a live implementing turn. */
export function isRunningQueueWorkFlowItem(
  item: FlowItem,
): item is QueueWorkFlowItem {
  return item.queueStage === "running" && isQueueWorkRoot(item);
}

/** Parked queue row: a root that left its slot and sits above the head. */
export function isParkedQueueWorkFlowItem(
  item: FlowItem,
): item is QueueWorkFlowItem {
  return item.queueStage === "parked" && isQueueWorkRoot(item);
}

/** Paused queue row: a slot-holding root with no live implementing turn. */
export function isPausedQueueWorkFlowItem(
  item: FlowItem,
): item is QueueWorkFlowItem {
  return item.queueStage === "paused" && isQueueWorkRoot(item);
}

/** Waiting queue row: a queued work root not holding a slot. */
export function isWaitingQueueWorkFlowItem(
  item: FlowItem,
): item is QueueWorkFlowItem {
  return item.queueStage === "waiting" && isQueueWorkRoot(item);
}

/** Actively implementing work root that holds no implementing slot. */
function isSlotlessActivelyImplementingRoot(
  issue: IssueRecord,
  state: DerivedState | undefined,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  if (issue.kind !== "root") return false;
  if (holdsImplementingSlot(issue, state, issues, derived)) return false;
  return rootHasActivelyImplementingStory(issue.id, issues, derived);
}

function isAwaitingStartStory(
  item: FlowItem,
): item is FlowItem & { issue: StoryRecord } {
  return (
    item.issue.kind === "story" &&
    !item.issue.archived &&
    item.state?.awaitingStart === true
  );
}

/** Stacked Story awaiting kick-off in Ready for implementation. */
export function isAwaitingStartStoryFlowItem(
  item: FlowItem,
): item is FlowItem & { issue: StoryRecord } {
  return isAwaitingStartStory(item) && !flowItemNeedsAttention(item);
}

/**
 * Ready work root the cockpit can queue: plan final, has a runnable Story, and
 * a todo root, a root with not-started work, or a slotless actively
 * implementing root.
 */
export function isReadyWorkFlowItem(
  item: FlowItem,
  issues: IssueRecord[] = [],
  derived: Record<string, DerivedState> = {},
): item is FlowItem & { issue: RootRecord } {
  if (item.issue.kind !== "root") return false;
  if (
    !workRootPlanIsFinal(item.issue) ||
    flowItemNeedsAttention(item) ||
    !rootHasRunnableStory(item.state)
  ) {
    return false;
  }
  return readyToQueueOrSlotless(item.issue, item.state, issues, derived);
}

/**
 * Pre-partition ready bucket. Plan-final roots with a runnable Story that are
 * ready to queue or implementing without a slot belong. A flagged root in that
 * shape whose plan is not final or has no runnable Story also belongs, so the
 * cockpit can lift it into Needs attention. The Ready for implementation group
 * is what remains after that lift.
 */
function readyForImplementation(
  item: FlowItem & { issue: RootRecord },
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  if (!readyToQueueOrSlotless(item.issue, item.state, issues, derived)) {
    return false;
  }
  if (flowItemNeedsAttention(item)) return true;
  return (
    workRootPlanIsFinal(item.issue) &&
    rootHasRunnableStory(item.state)
  );
}

function readyToQueueOrSlotless(
  issue: RootRecord,
  state: DerivedState | undefined,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  if (issue.workQueuedAt) return false;
  if (isSlotlessActivelyImplementingRoot(issue, state, issues, derived)) {
    return true;
  }
  return (
    state?.rootStatus === "todo" ||
    rootPlacedInReady(issue.id, issues, derived)
  );
}

/** Whether a cockpit row pulses and can light its bucket spine. */
export function flowRowIsLive(
  item: FlowItem,
  queueStage: QueueStage | undefined,
  baseRailState: RailNodeState,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  if (queueStage === "running") return true;
  if (queueStage != null) return false;
  if (baseRailState !== "in-flight") return false;
  return !isSlotlessActivelyImplementingRoot(
    item.issue,
    item.state,
    issues,
    derived,
  );
}

export type FlowBuckets = {
  readyToLand: FlowItem[];
  ready: FlowItem[];
  queue: FlowItem[];
  recentlyMerged: FlowItem[];
};

export type FlowScope = {
  projectId?: string;
};

/** Attention for Flow: the stored flag on work roots and Stories. */
export function flowItemNeedsAttention(item: FlowItem): boolean {
  return storedAttentionIssue(item) !== undefined;
}

/** Why the stored attention flag is up. */
export function flowItemAttentionReason(item: FlowItem): string | null {
  return storedAttentionIssue(item)?.attentionReason ?? null;
}

function storedAttentionIssue(item: FlowItem) {
  return hasAttention(item.issue) && item.issue.needsAttention
    ? item.issue
    : undefined;
}

function rootPlacedInReady(
  rootId: string,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  if (derived[rootId]?.liveRun) return false;
  return (
    !rootHasActivelyImplementingStory(rootId, issues, derived) &&
    rootStories(rootId, issues).some(
      (story) => derived[story.id]?.storyStatus === "not-started",
    )
  );
}

function shouldOmitRoot(
  rootId: string,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  return (
    !rootHasActivelyImplementingStory(rootId, issues, derived) &&
    rootEveryUnmergedStoryReadyToLand(rootId, issues, derived)
  );
}

/** True for a superseded work root and for each Story in one. */
function onSupersededWorkRoot(
  issue: IssueRecord,
  derived: Record<string, DerivedState>,
): boolean {
  const rootId = issue.kind === "story" ? issue.partOf : issue.id;
  return derived[rootId]?.superseded === true;
}

/** Epoch millis for a merge stamp. Anything else is not a merge time. */
function mergedAtMs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return undefined;
  return ms;
}

/**
 * Instant that orders a Recently merged work root: the latest `mergedAt`
 * among its Stories. An unparseable stamp is not a merge time; the row is
 * omitted instead of sorting by `updatedAt`.
 */
function recentlyMergedInstant(
  root: RootRecord,
  issues: IssueRecord[],
): number | undefined {
  let latestMs = Number.NEGATIVE_INFINITY;
  let found = false;
  for (const story of rootStories(root.id, issues)) {
    const ms = mergedAtMs(story.mergedAt);
    if (ms === undefined) continue;
    if (ms > latestMs) {
      latestMs = ms;
      found = true;
    }
  }
  return found ? latestMs : undefined;
}

/**
 * Bucket work roots and Stories into readyToLand / ready / queue /
 * recentlyMerged. Pure view-model — no I/O. A superseded work root and its
 * Stories are in no bucket. `queue` is the Project work queue:
 * parked, running, paused, and waiting roots. Ready-to-land Stories go to
 * `readyToLand`; a root whose every unmerged Story is Ready to land is left
 * out. `recentlyMerged` keeps done roots that have a merge instant, newest
 * first; equal instants tie-break on issue id, smaller id first. The ready
 * bucket holds awaiting-start stacked Stories and {@link readyForImplementation}
 * roots: the Ready for implementation group is that bucket after flagged rows
 * are lifted out.
 */
export function flowBuckets(
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
  scope: FlowScope = {},
): FlowBuckets {
  const byId = issuesById(issues);
  const inScope = (issue: IssueRecord) =>
    scope.projectId === undefined ||
    projectIdOf(issue.id, byId) === scope.projectId;

  const readyToLand: FlowItem[] = [];
  const ready: FlowItem[] = [];
  const queue: FlowItem[] = [];
  const recentlyMergedRanked: { item: FlowItem; at: number }[] = [];

  for (const issue of issues) {
    if (!inScope(issue) || onSupersededWorkRoot(issue, derived)) continue;
    const state = derived[issue.id];
    const item: FlowItem = { issue, state };
    if (issue.kind === "story") {
      if (isReadyToLandStory(issue, state, issues)) readyToLand.push(item);
      else if (isAwaitingStartStory(item)) ready.push(item);
      continue;
    }
    if (issue.kind !== "root") continue;
    const stage = queueStage(issue, state, issues, derived);
    if (stage) {
      queue.push({ ...item, queueStage: stage });
    } else if (shouldOmitRoot(issue.id, issues, derived)) {
      continue;
    } else if (isIssueComplete(issue, state)) {
      const at = recentlyMergedInstant(issue, issues);
      // No merge instant: leave the row out of every bucket. Recently merged
      // excludes it, and it is not ready or in the queue.
      if (at !== undefined) {
        recentlyMergedRanked.push({ item, at });
      }
    } else if (readyForImplementation({ issue, state }, issues, derived)) {
      ready.push(item);
    }
  }

  queue.sort(compareQueueItems);

  recentlyMergedRanked.sort((a, b) => {
    if (a.at !== b.at) return b.at - a.at;
    return a.item.issue.id.localeCompare(b.item.issue.id);
  });
  const recentlyMerged = recentlyMergedRanked.map((entry) => entry.item);

  return { readyToLand, ready, queue, recentlyMerged };
}
