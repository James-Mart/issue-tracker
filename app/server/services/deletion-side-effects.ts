import type { RetainedWorktree } from "./deletion.js";

/** Drop outline replay trees and attempt worktree removal before a deletion commits. */
export async function prepareDeletionSideEffects(
  deleteIds: readonly string[],
  kinds: ReadonlyMap<string, string>,
): Promise<RetainedWorktree[]> {
  // Loaded on call so this module does not statically import the issue service.
  const { removeOutlineReplayTree } = await import("./outline-storybook.js");
  const { attemptReviewWorktreeRemoval } = await import("./review-worktree.js");
  const { attemptStoryWorktreeRemoval } = await import("./worktree.js");
  const retained: RetainedWorktree[] = [];
  const isOutline = (delId: string) => kinds.get(delId) === "outline";
  for (const outlineId of deleteIds.filter(isOutline)) {
    await removeOutlineReplayTree(outlineId);
  }
  for (const delId of deleteIds.filter((delId) => kinds.has(delId) && !isOutline(delId))) {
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
