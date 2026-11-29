import type { DeletionResult } from "./server/services/deletion.js";

export function printDeletionResult(result: DeletionResult): void {
  console.log(`deleted ${result.deleted.join(", ")}`);
  for (const { id: bid, to } of result.repointed) {
    console.log(`  repointed ${bid}.stackedOn -> ${to ?? "main"}`);
  }
  for (const { id: bid } of result.unblocked) {
    console.log(`  dropped deleted blocker from ${bid}.blockedBy`);
  }
  for (const { id: bid } of result.droppedSourceIdea) {
    console.log(`  cleared ${bid}.sourceIdea`);
  }
  for (const { id: bid } of result.droppedSourceOutline) {
    console.log(`  cleared ${bid}.sourceOutline`);
  }
  for (const { id: wid, path } of result.retainedWorktrees) {
    console.log(`  retained worktree for ${wid} at ${path}`);
  }
}
