import type { MergePolicy } from "../issue-constants.js";
import type { IssueRecord, Problem } from "./issue.js";

export const STORY_STATUSES = [
  "not-started",
  "in-progress",
  "pr-open",
  "merged",
] as const;
export const EPIC_STATUSES = ["todo", "in-progress", "done"] as const;
export const IDEA_STATUSES = [
  "captured",
  "planning",
  "outlined",
  "planned",
  "awaiting-direction",
] as const;
export type StoryStatus = (typeof STORY_STATUSES)[number];
export type EpicStatus = (typeof EPIC_STATUSES)[number];
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

export const IDEA_PLAN_OUTPUT_STATUSES = [
  "outlined",
  "planned",
] as const satisfies readonly IdeaStatus[];

export function ideaHasPlanOutput(status: IdeaStatus | undefined): boolean {
  return (
    status !== undefined &&
    (IDEA_PLAN_OUTPUT_STATUSES as readonly IdeaStatus[]).includes(status)
  );
}

export function ideaStatusNeedsAttention(status: IdeaStatus | undefined): boolean {
  return status === "awaiting-direction" || ideaHasPlanOutput(status);
}

export interface DerivedWorktree {
  path?: string;
  exists: boolean;
  uncommittedCount: number;
  atRiskCommitCount: number;
  retained: boolean;
  locked: boolean;
  setupFailed?: boolean;
  setupLogPath?: string;
  setupOutput?: string;
  blockedReason?: "parent-branch";
}

/** Git facts served with each Story on `GET /api/projects/:projectId/worktrees`. */
export interface StoryWorktreeGitState {
  dirty: boolean;
  dirtyPaths: string[];
  /** Abbrev `branch@{upstream}` when one is configured. */
  upstream?: string;
  ahead: number;
  behind: number;
}

export interface ProjectStoryWorktree
  extends DerivedWorktree,
    StoryWorktreeGitState {}

export interface ProjectWorktreesResponse {
  worktrees: Record<string, ProjectStoryWorktree>;
}

/** Derived lock for root merge-base and merge-policy writes. */
export type MergeSettingsLock =
  | { locked: false }
  | { locked: true; reason: string };

export interface DerivedState {
  blocked: boolean;
  storyStatus?: StoryStatus;
  /** On Epics and work roots, from their Stories. */
  epicStatus?: EpicStatus;
  /** Work root only. True when it holds a Story and every Story it holds is merged. */
  merged?: boolean;
  ideaStatus?: IdeaStatus;
  /** True when any issue-anchored conversation on this issue is live. */
  liveRun?: boolean;
  /** Non-archived `implementing` session on this issue. */
  implementingOpen?: boolean;
  /** That session has a live run. */
  implementingLive?: boolean;
  /** True when a stored review still covers every done Task on the Story. */
  reviewCurrent?: boolean;
  /** Derived git fork-point ref (see resolveMergeBase). */
  mergeBase?: string;
  /** Effective merge policy (stored override else inherited from parent). */
  mergePolicy?: MergePolicy;
  /** Epic, root project-level Story, and Story-with-task provenance ids for this Idea. */
  planRoots?: string[];
  /** Outlines in the same Project whose stored `sourceIdea` is this Idea. */
  generatedOutlines?: string[];
  /**
   * Outline only. `concludedAt` is set, `outOfBand` is not true, no root
   * links the outline, and no decomposition session has a live run. The
   * live-run clause is applied by `list()`, not the pure `derive()` pass.
   */
  readyToDecompose?: boolean;
  /**
   * Outline only. True when an open linked root is behind. `behind` on that
   * root stays derived from its `sourceOutline`.
   */
  reconciliationNeeded?: boolean;
  /**
   * Outline only. True while a per-root placement chain is stored, or while
   * a decomposer run is live. The live-run clause is applied by `list()`.
   */
  placementLive?: boolean;
  /** True when sourceIdea names an Idea present in the set and the root has no `releasedAt`. */
  planNotFinal?: boolean;
  /**
   * True when `sourceOutline` names a version older than that outline's latest
   * and the item is unmerged. Epics, Stories, and Tasks. A Story or Task in an
   * Effort is behind when it is unmerged and its `coversOutlineVersion` is
   * unset or older than the Effort's latest outline version. A work root is
   * behind when any open Story in it is.
   */
  behind?: boolean;
  /**
   * Present on Epics and project-level root Stories. The reason matches the
   * `merge-settings-locked` error `setRootMergeSettings` throws in human mode.
   */
  mergeSettingsLock?: MergeSettingsLock;
}

export interface IssuesResponse {
  issues: IssueRecord[];
  problems: Problem[];
  derived: Record<string, DerivedState>;
}
