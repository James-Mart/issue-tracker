import { UPDATE_FROM_MERGE_BASE_TITLE } from "@server/issue-constants";
import type { StoryCommitSync } from "@server/services/story-commit-sync";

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

/**
 * An unmerged Story offers a follow-up Effort and, on a branch, an update from
 * its merge base. An unlocked one on a branch also offers syncing Tasks from
 * its local commits.
 */
export function storyAppendActions(story: {
  merged: boolean;
  locked?: boolean;
  branchName?: string;
  hasOpenMergeBaseTask?: boolean;
}): { addEffort: boolean; updateFromMergeBase: boolean; syncFromCommits: boolean } {
  if (story.merged) {
    return { addEffort: false, updateFromMergeBase: false, syncFromCommits: false };
  }
  return {
    addEffort: true,
    updateFromMergeBase: Boolean(story.branchName && !story.hasOpenMergeBaseTask),
    syncFromCommits: Boolean(story.branchName && !story.locked),
  };
}

/**
 * Tooltip and accessible name for the sync-from-commits button. `sync` is
 * undefined while the state loads or after it fails to load.
 */
export function syncFromCommitsLabel({
  sync,
  failed,
  pending,
}: {
  sync: StoryCommitSync | undefined;
  failed: boolean;
  pending: boolean;
}): string {
  if (pending) return "Adding tasks from commits…";
  if (!sync) return failed ? "Can't read local commits" : "Checking local commits…";
  switch (sync.state) {
    case "ready": {
      const count = sync.untracked.length;
      return `Add ${count} task${count === 1 ? "" : "s"} from local commits`;
    }
    case "in-sync":
      return "Every local commit already has a task";
    case "rewritten":
      return "Can't add tasks from commits: branch history was rewritten";
    case "interleaved":
      return "Can't add tasks from commits: an untracked commit sits between tracked ones";
  }
}
