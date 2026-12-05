import type { DerivedWorktree } from "@server/schemas";
import { worktreeNounCount } from "./worktree-card";

export type StoryMergeGuard =
  | { blocked: false; reason: undefined }
  | { blocked: true; unpushedCommitCount: number; reason: string };

/**
 * Shared Merge guard: keeps a Story's Merge control visible but disabled while
 * the branch still has unpushed commits.
 */
export function storyMergeGuard(
  worktree: Pick<DerivedWorktree, "unpushedCommitCount"> | undefined,
): StoryMergeGuard {
  // Worktree reads load after the issue list; leave Merge unblocked while
  // absent rather than flashing a disabled state, and let POST /merge enforce.
  const count = worktree?.unpushedCommitCount ?? 0;
  if (count > 0) {
    return {
      blocked: true,
      unpushedCommitCount: count,
      reason: worktreeNounCount(count, "unpushed commit", "unpushed commits"),
    };
  }
  return { blocked: false, reason: undefined };
}
