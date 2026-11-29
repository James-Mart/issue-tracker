import { parseIssue, type Issue, type IssuePatch } from "../schemas.js";
import { IssueError } from "./errors.js";
import { mergeIssue } from "./merge.js";

export interface Repoint {
  id: string;
  // The deleted branch's own fork point that this branch inherits; absent means
  // it now forks the Project trunk (no `stackedOn`).
  to?: string;
}

/** Fields the deletion planner reads. Issue records satisfy this. */
export interface DeletionMember {
  id: string;
  kind: string;
  partOf?: string;
  stackedOn?: string;
  story?: string;
}

export interface DeletionPlan {
  // The target plus everything transitively `partOf` it (the containment
  // closure), plus the reviews of every Story in that closure.
  deleteIds: string[];
  // Surviving branches whose `stackedOn` pointed into the delete set, spliced to
  // the deleted branch's own fork point.
  repoint: Repoint[];
}

export interface RetainedWorktree {
  id: string;
  path: string;
}

// The outcome `remove()` returns once the plan has been applied.
export interface DeletionResult {
  deleted: string[];
  repointed: Repoint[];
  // Worktrees that refused automatic removal (no `--discard`) and remain on disk.
  retainedWorktrees: RetainedWorktree[];
}

/** A review goes with its source Story. Adds those reviews to `deleteSet`. */
export function addReviewsOfDeletedStories(
  issues: readonly DeletionMember[],
  deleteSet: Set<string>,
): void {
  for (const issue of issues) {
    if (issue.kind === "review" && issue.story !== undefined && deleteSet.has(issue.story)) {
      deleteSet.add(issue.id);
    }
  }
}

// Closure of `seeds`: each seed, everything transitively `partOf` those ids,
// and the reviews of every Story in that closure. A seed need not be an issue
// record (an Effort id, or a record that lives only inside the Effort).
export function expandDeletionSet(
  issues: readonly DeletionMember[],
  seeds: readonly string[],
): Set<string> {
  const childrenOf = new Map<string, string[]>();
  for (const issue of issues) {
    if (issue.kind === "project") continue;
    if (typeof issue.partOf !== "string") continue;
    const bucket = childrenOf.get(issue.partOf) ?? [];
    bucket.push(issue.id);
    childrenOf.set(issue.partOf, bucket);
  }

  const deleteSet = new Set<string>();
  const queue = [...seeds];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (deleteSet.has(current)) continue;
    deleteSet.add(current);
    for (const child of childrenOf.get(current) ?? []) queue.push(child);
  }
  addReviewsOfDeletedStories(issues, deleteSet);
  return deleteSet;
}

// A surviving Story `stackedOn` a deleted Story (always within one work root)
// is spliced to the deleted Story's own fork point, walking up until a
// surviving Story (or `undefined` = the root's merge base). `partOf` never
// needs repair: anything that points into the delete set via `partOf` is itself
// contained and therefore also deleted.
export function repairForeignReferences(
  issues: readonly DeletionMember[],
  deleteSet: ReadonlySet<string>,
): Pick<DeletionPlan, "repoint"> {
  const byId = new Map(issues.map((issue) => [issue.id, issue]));

  // Follow `stackedOn` up from a deleted branch until a surviving branch is
  // found (the spliced fork point) or the chain ends (no `stackedOn` → Project trunk).
  const survivingForkPoint = (deletedBranchId: string): string | undefined => {
    let cursor: string | undefined = deletedBranchId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const branch = byId.get(cursor);
      const next = branch?.kind === "story" ? branch.stackedOn : undefined;
      if (!next) return undefined;
      if (!deleteSet.has(next)) return next;
      cursor = next;
    }
    return undefined;
  };

  const repoint: Repoint[] = [];
  for (const issue of issues) {
    if (deleteSet.has(issue.id)) continue;
    if (issue.kind === "story" && issue.stackedOn && deleteSet.has(issue.stackedOn)) {
      repoint.push({ id: issue.id, to: survivingForkPoint(issue.stackedOn) });
    }
  }
  return { repoint };
}

// Pure, filesystem-free planner for deleting an issue.
export function planDeletion(issues: Issue[], id: string): DeletionPlan {
  const seeds = issues.some((issue) => issue.id === id) ? [id] : [];
  const deleteSet = expandDeletionSet(issues, seeds);
  return { deleteIds: [...deleteSet], ...repairForeignReferences(issues, deleteSet) };
}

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
