import { parseIssue, type Issue, type IssuePatch } from "../schemas.js";
import type { DeletionPlan } from "./deletion-plan.js";
import { IssueError } from "./errors.js";
import { mergeIssue } from "./merge.js";

export * from "./deletion-plan.js";

/** Survivors after a deletion plan, with patched records ready to write. */
export function applyDeletionPlan(
  issues: readonly Issue[],
  plan: DeletionPlan,
  now: string,
): { survivors: Issue[]; persist: Issue[] } {
  const deleteSet = new Set(plan.deleteIds);
  const patchOf = new Map<string, IssuePatch>();
  for (const { id: bid, to } of plan.repoint) {
    const patch = patchOf.get(bid) ?? {};
    patch.stackedOn = to ?? null;
    patchOf.set(bid, patch);
  }

  const survivors: Issue[] = [];
  const persist: Issue[] = [];
  for (const issue of issues) {
    if (deleteSet.has(issue.id)) continue;
    const patch = patchOf.get(issue.id);
    if (!patch) {
      survivors.push(issue);
      continue;
    }
    const parsed = parseIssue(mergeIssue(issue, patch));
    if (!parsed.ok) throw new IssueError("validation", parsed.message);
    parsed.issue.updatedAt = now;
    survivors.push(parsed.issue);
    persist.push(parsed.issue);
  }
  return { survivors, persist };
}
