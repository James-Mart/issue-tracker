import type { MergePolicy } from "../issue-constants.js";
import type { IssueRecord, Problem } from "./issue.js";

export const STORY_STATUSES = [
  "not-started",
  "in-progress",
  "pr-open",
  "merged",
] as const;
export const ROOT_STATUSES = ["todo", "in-progress", "done"] as const;
export type StoryStatus = (typeof STORY_STATUSES)[number];
export type RootStatus = (typeof ROOT_STATUSES)[number];

export interface DerivedWorktree {
  path?: string;
  exists: boolean;
  uncommittedCount: number;
  unpushedCommitCount: number;
  pushBlockedByStoryId?: string;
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
  /** On work roots, from their Stories. */
  rootStatus?: RootStatus;
  /** Work root only. True when it holds a Story and every Story it holds is merged. */
  merged?: boolean;
  /**
   * Work root only. True while it is unarchived and unmerged and an
   * unarchived work root names it as `source`.
   */
  superseded?: boolean;
  /** Work root only, while superseded: the unarchived work root naming it as `source`. */
  supersededBy?: string;
  /**
   * Work root only, while superseded: the work root its chain of derived work
   * roots ends on, the one that can be worked.
   */
  activeWorkRoot?: string;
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
  /**
   * A Story or Task is behind when it is unmerged and its
   * `coversOutlineVersion` is unset or older than its Effort's latest outline
   * version. A work root is behind when any open Story in it is.
   */
  behind?: boolean;
  /**
   * Present on work roots. The reason matches the `merge-settings-locked`
   * error `setRootMergeSettings` throws in human mode.
   */
  mergeSettingsLock?: MergeSettingsLock;
  /** Story only. True when unarchived and no ancestor in `stackedOn` is unmerged. */
  top?: boolean;
  /**
   * Story only. True when unarchived, stacked, `not-started`, `startRequestedAt`
   * is unset, and its parent is unmerged and ready to land.
   */
  awaitingStart?: boolean;
  /** Story only. True when unarchived, `startRequestedAt` is set, and `not-started`. */
  startRequested?: boolean;
  /**
   * Work root only. True when some unarchived Story is an unfinished
   * `in-progress` Story (not ready to land), or is `not-started` with `top`
   * or `startRequested`, and has no open outline check.
   */
  hasRunnableStory?: boolean;
  /**
   * Story only. True when a commit-sync outline check is open (`queued`,
   * `checking`, `waiting`, `reconciling`, `failed`) or a review submission on
   * this Story has an active outline check.
   */
  outlineCheckOpen?: boolean;
  /**
   * Work root only. First Story in sequence order with `outlineCheckOpen` true;
   * omitted when none has an open outline check.
   */
  outlineCheckStoryId?: string;
}

export interface IssuesResponse {
  issues: IssueRecord[];
  problems: Problem[];
  derived: Record<string, DerivedState>;
}
