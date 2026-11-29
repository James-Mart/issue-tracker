import type { DeletionResult } from "./server/services/deletion.js";

export function printDeletionResult(result: DeletionResult): void {
  console.log(`deleted ${result.deleted.join(", ")}`);
  for (const { id: bid, to } of result.repointed) {
    console.log(`  repointed ${bid}.stackedOn -> ${to ?? "main"}`);
  }
  for (const { id: wid, path } of result.retainedWorktrees) {
    console.log(`  retained worktree for ${wid} at ${path}`);
  }
}
