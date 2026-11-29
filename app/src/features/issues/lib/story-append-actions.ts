import { UPDATE_FROM_MERGE_BASE_TITLE } from "@server/issue-constants";

export function hasOpenUpdateFromMergeBaseTask(
  issues: readonly {
    kind: string;
    partOf?: string;
    title: string;
    status?: string;
  }[],
  storyId: string,
): boolean {
  return issues.some(
    (issue) =>
      issue.kind === "task" &&
      issue.partOf === storyId &&
      issue.title === UPDATE_FROM_MERGE_BASE_TITLE &&
      issue.status !== "done",
  );
}

export const ADD_EFFORT_HELPER =
  "Creates an effort in this Story's project. Planning it opens a new work root.";

export function followUpEffortTitle(storyTitle: string): string {
  return `Follow-up to ${storyTitle}`;
}

/** An unmerged Story offers a follow-up Effort and, on a branch, an update from its merge base. */
export function storyAppendActions(story: {
  merged: boolean;
  branchName?: string;
  hasOpenMergeBaseTask?: boolean;
}): { addEffort: boolean; updateFromMergeBase: boolean } {
  if (story.merged) return { addEffort: false, updateFromMergeBase: false };
  return {
    addEffort: true,
    updateFromMergeBase: Boolean(story.branchName && !story.hasOpenMergeBaseTask),
  };
}
