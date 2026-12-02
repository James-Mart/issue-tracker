import {
  type StoryStatus,
  type TaskStatus,
  type RootStatus,
  type ReviewStatus,
  type RetroStatus,
  type IssueRecord,
  type DerivedState,
} from "@server/schemas";
import { isIssueComplete } from "@server/services/issue-complete";
import type { BadgeProps } from "@/components/ui/badge";
import {
  leafTaskProgressOf,
  progressOfTasks,
  type LeafTaskProgress,
  type TreeRowIndexes,
} from "./tree-row-indexes";

/** Effort is concluded, in band, and waiting on a human to decompose. */
export const READY_TO_DECOMPOSE_LABEL = "Ready to decompose";

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "todo",
  "in-progress": "in progress",
  done: "done",
};

export const TASK_STATUS_BADGE_VARIANT: Record<
  TaskStatus,
  NonNullable<BadgeProps["variant"]>
> = {
  todo: "todo",
  "in-progress": "inProgress",
  done: "done",
};

export const STORY_STATUS_LABEL: Record<StoryStatus, string> = {
  "not-started": "not started",
  "in-progress": "in progress",
  "pr-open": "PR open",
  merged: "merged",
};

export const STORY_STATUS_BADGE_VARIANT: Record<
  StoryStatus,
  NonNullable<BadgeProps["variant"]>
> = {
  "not-started": "todo",
  "in-progress": "inProgress",
  "pr-open": "outline",
  merged: "done",
};

export const ROOT_STATUS_LABEL: Record<RootStatus, string> = {
  todo: "todo",
  "in-progress": "in progress",
  done: "done",
};

export const ROOT_STATUS_BADGE_VARIANT: Record<
  RootStatus,
  NonNullable<BadgeProps["variant"]>
> = {
  todo: "todo",
  "in-progress": "inProgress",
  done: "done",
};

export const REVIEW_LABEL: Record<ReviewStatus, string> = {
  passed: "passed",
  failed: "failed",
  "awaiting-human": "awaiting human",
};

export const REVIEW_BADGE_VARIANT: Record<
  ReviewStatus,
  NonNullable<BadgeProps["variant"]>
> = {
  passed: "done",
  failed: "destructive",
  "awaiting-human": "warn",
};

export const RETRO_LABEL: Record<RetroStatus, string> = {
  "in-progress": "in progress",
  done: "done",
};

export const RETRO_BADGE_VARIANT: Record<
  RetroStatus,
  NonNullable<BadgeProps["variant"]>
> = {
  "in-progress": "inProgress",
  done: "done",
};

/** True when an agent is actively working this task (status in-progress). */
export function isInFlight(
  issue: IssueRecord,
  _state?: DerivedState | undefined,
): boolean {
  return issue.kind === "task" && issue.status === "in-progress";
}

/** True when any issue in the set has active in-flight work. */
export function hasInFlightWork(
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  return issues.some(
    (issue) =>
      derived[issue.id]?.liveRun === true ||
      isInFlight(issue, derived[issue.id]),
  );
}

export { isIssueComplete };

type TaskRecord = Extract<IssueRecord, { kind: "task" }>;

/** Leaf tasks under a Story or work root; empty for other kinds. */
export function leafTasksOf(
  issue: IssueRecord,
  issues: IssueRecord[],
): TaskRecord[] {
  if (issue.kind === "story") {
    return issues.filter(
      (candidate): candidate is TaskRecord =>
        candidate.kind === "task" && candidate.partOf === issue.id,
    );
  }
  if (issue.kind === "root") {
    const storyIds = new Set(
      issues
        .filter((candidate) => candidate.kind === "story" && candidate.partOf === issue.id)
        .map((candidate) => candidate.id),
    );
    return issues.filter(
      (candidate): candidate is TaskRecord =>
        candidate.kind === "task" && storyIds.has(candidate.partOf),
    );
  }
  return [];
}

/**
 * True when a Story is implementation-complete and waiting on merge:
 * `pr-open`, or manual policy with no `prUrl` and every leaf task done.
 * `progress` is that story's precomputed leaf-task count; omit it when none.
 */
function isReadyToLandWithProgress(
  issue: IssueRecord,
  state: DerivedState | undefined,
  progress: LeafTaskProgress | undefined,
): boolean {
  if (issue.kind !== "story") return false;
  if (issue.merged || state?.storyStatus === "merged") return false;
  if (state?.storyStatus === "pr-open") return true;
  const mergePolicy = state?.mergePolicy;
  if (mergePolicy !== "manual" || issue.prUrl) return false;
  return (
    progress !== undefined &&
    progress.total > 0 &&
    progress.done === progress.total
  );
}

/**
 * True when a Story is implementation-complete and waiting on merge:
 * `pr-open`, or manual policy with no `prUrl` and every leaf task done.
 */
export function isReadyToLandStory(
  issue: IssueRecord,
  state: DerivedState | undefined,
  issues: IssueRecord[],
): boolean {
  return isReadyToLandWithProgress(
    issue,
    state,
    progressOfTasks(leafTasksOf(issue, issues), (task) => task.status),
  );
}

/** Indexed form of {@link isReadyToLandStory}. */
export function isReadyToLandFromIndexes(
  issue: IssueRecord,
  state: DerivedState | undefined,
  indexes: TreeRowIndexes,
): boolean {
  return isReadyToLandWithProgress(
    issue,
    state,
    leafTaskProgressOf(issue, indexes),
  );
}

export function rootHasActivelyImplementingStory(
  rootId: string,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  return rootStories(rootId, issues).some((story) =>
    storyIsActivelyImplementing(story, derived[story.id], issues),
  );
}

export function rootStories(
  rootId: string,
  issues: IssueRecord[],
): Array<IssueRecord & { kind: "story" }> {
  return issues.filter(
    (candidate): candidate is IssueRecord & { kind: "story" } =>
      candidate.kind === "story" && candidate.partOf === rootId,
  );
}

/** True when the work root has an unmerged Story and every one is Ready to land. */
export function rootEveryUnmergedStoryReadyToLand(
  rootId: string,
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  const unmerged = rootStories(rootId, issues).filter(
    (story) => derived[story.id]?.storyStatus !== "merged" && !story.merged,
  );
  return (
    unmerged.length > 0 &&
    unmerged.every((story) =>
      isReadyToLandStory(story, derived[story.id], issues),
    )
  );
}

/** A work root's plan is final once release has stamped `releasedAt`. */
export function workRootPlanIsFinal(root: { releasedAt?: string }): boolean {
  return root.releasedAt !== undefined;
}

/**
 * True when a work root's loop is finished: done, or every unmerged Story in
 * it is Ready to land.
 */
export function isWorkRootFinished(
  root: IssueRecord & { kind: "root" },
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  if (isIssueComplete(root, derived[root.id])) return true;
  return rootEveryUnmergedStoryReadyToLand(root.id, issues, derived);
}

/** True when a Story is in progress and not Ready to land. */
export function storyIsActivelyImplementing(
  issue: IssueRecord,
  state: DerivedState | undefined,
  issues: IssueRecord[],
): boolean {
  return (
    state?.storyStatus === "in-progress" &&
    !isReadyToLandStory(issue, state, issues)
  );
}

/** Tabular leaf-task progress (`done/total`) for row count slots; undefined when none. */
export function leafTaskProgressCount(
  issue: IssueRecord,
  indexes: TreeRowIndexes,
): string | undefined {
  const progress = leafTaskProgressOf(issue, indexes);
  if (!progress || progress.total === 0) return undefined;
  return `${progress.done}/${progress.total}`;
}
