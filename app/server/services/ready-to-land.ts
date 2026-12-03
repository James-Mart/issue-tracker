import type { DerivedState, IssueRecord } from "../schemas.js";

export interface TaskProgressCounts {
  done: number;
  total: number;
}

/**
 * Core ready-to-land predicate shared by server derivation and client helpers.
 * `progress` is precomputed leaf-task counts, omitted when the Story has no tasks.
 */
export function isReadyToLandWithProgress(
  issue: IssueRecord,
  state: DerivedState | undefined,
  progress: TaskProgressCounts | undefined,
): boolean {
  if (issue.kind !== "story") return false;
  if (issue.merged || state?.storyStatus === "merged") return false;
  if (state?.storyStatus === "pr-open") return true;
  if (state?.mergePolicy !== "manual" || issue.prUrl) return false;
  if (state?.reviewCurrent !== true || issue.review === "awaiting-human") {
    return false;
  }
  return (
    progress !== undefined &&
    progress.total > 0 &&
    progress.done === progress.total
  );
}
