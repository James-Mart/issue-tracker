import type { RetainedWorktree } from "./deletion.js";

/**
 * Before a deletion commits: drop the deleted Effort's mockup replay tree, if
 * an Effort is being deleted, and attempt worktree removal for each issue.
 */
export async function prepareDeletionSideEffects(
  deleteIds: readonly string[],
  kinds: ReadonlyMap<string, string>,
  effortId?: string,
): Promise<RetainedWorktree[]> {
  // Loaded on call so this module does not statically import the issue service.
  const { removeOutlineReplayTree } = await import("./outline-storybook.js");
  const { attemptReviewWorktreeRemoval } = await import("./review-worktree.js");
  const { attemptStoryWorktreeRemoval } = await import("./worktree.js");
  const retained: RetainedWorktree[] = [];
  if (effortId !== undefined) await removeOutlineReplayTree(effortId);
  for (const delId of deleteIds.filter((delId) => kinds.has(delId))) {
    const result =
      kinds.get(delId) === "review"
        ? await attemptReviewWorktreeRemoval(delId)
        : await attemptStoryWorktreeRemoval(delId);
    if (result.outcome === "retained") {
      retained.push({ id: delId, path: result.path });
    }
  }
  return retained;
}
