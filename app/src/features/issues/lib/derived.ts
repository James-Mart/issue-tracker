import { isHumanLandMergePolicy } from "@server/fields";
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
import {
  isActivelyImplementingWithProgress,
  isReadyToLandWithProgress,
} from "@server/services/ready-to-land";
import type { BadgeProps } from "@/components/ui/badge";
import {
  leafTaskProgressOf,
  progressOfTasks,
  type TreeRowIndexes,
} from "./tree-row-indexes";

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

/**
 * True when an agent conversation on any issue in the set is live. A Task's
 * stored `in-progress` status does not count; it outlives a stopped run.
 */
export function hasLiveAgentRun(
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  return issues.some((issue) => {
    const state = derived[issue.id];
    return state?.liveRun === true || state?.implementingLive === true;
  });
}

export { isIssueComplete };

type TaskRecord = Extract<IssueRecord, { kind: "task" }>;

/** Leaf tasks under a Story or work root; empty for other kinds. */
export function leafTasksOf(
  issue: IssueRecord,
  issues: readonly IssueRecord[],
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
 * A Story is finished when it has Tasks and every one is done, whatever its
 * pull request or review state.
 */
export function storyIsFinished(
  story: Extract<IssueRecord, { kind: "story" }>,
  issues: readonly IssueRecord[],
): boolean {
  const progress = progressOfTasks(
    leafTasksOf(story, issues),
    (task) => task.status,
  );
  return progress !== undefined && progress.done === progress.total;
}

/**
 * True when a Story qualifies for Open pull request: finished, unmerged,
 * under `manual` merge policy, and with no pull request yet.
 */
export function canOfferOpenPullRequest(
  story: Extract<IssueRecord, { kind: "story" }>,
  state: DerivedState | undefined,
  issues: readonly IssueRecord[],
): boolean {
  if (story.merged || state?.storyStatus === "merged") return false;
  if (story.prUrl) return false;
  if (!isHumanLandMergePolicy(state?.mergePolicy)) return false;
  return storyIsFinished(story, issues);
}

/**
 * True when a Story is implementation-complete and waiting on merge:
 * `pr-open`, or manual policy with no `prUrl`, every leaf task done, a current
 * story review (`reviewCurrent`), and `review` not `awaiting-human`.
 */
export function isReadyToLandStory(
  issue: IssueRecord,
  state: DerivedState | undefined,
  issues: readonly IssueRecord[],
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

/** Only explicit `false` excludes a root; absent derived state stays runnable. */
export function rootHasRunnableStory(state: DerivedState | undefined): boolean {
  return state?.hasRunnableStory ?? true;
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

/** Only explicit `true` counts; absent derived state is not superseded. */
export function isWorkRootSuperseded(state: DerivedState | undefined): boolean {
  return state?.superseded === true;
}

export function isStoryOnSupersededWorkRoot(
  story: { partOf: string },
  derived: Record<string, DerivedState> | undefined,
): boolean {
  return isWorkRootSuperseded(derived?.[story.partOf]);
}

/**
 * True when a work root holds no implementing slot: superseded, finished, or
 * `hasRunnableStory` is false.
 */
export function rootReleasesImplementingSlot(
  root: IssueRecord & { kind: "root" },
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): boolean {
  return (
    isWorkRootSuperseded(derived[root.id]) ||
    isWorkRootFinished(root, issues, derived) ||
    !rootHasRunnableStory(derived[root.id])
  );
}

/** True when a work root can be worked: unarchived, unmerged, and not superseded. */
export function workRootIsActive(
  root: { archived: boolean },
  state: DerivedState | undefined,
): boolean {
  return !root.archived && state?.merged !== true && !isWorkRootSuperseded(state);
}

/** True when a Story is in progress and not Ready to land. */
export function storyIsActivelyImplementing(
  issue: IssueRecord,
  state: DerivedState | undefined,
  issues: IssueRecord[],
): boolean {
  return isActivelyImplementingWithProgress(
    issue,
    state,
    progressOfTasks(leafTasksOf(issue, issues), (task) => task.status),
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
