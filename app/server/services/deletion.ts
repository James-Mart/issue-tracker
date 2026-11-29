import { parseIssue, type Issue, type IssuePatch } from "../schemas.js";
import { IssueError } from "./errors.js";
import { mergeIssue } from "./merge.js";

export interface Repoint {
  id: string;
  // The deleted branch's own fork point that this branch inherits; absent means
  // it now forks the Project trunk (no `stackedOn`).
  to?: string;
}

export interface Unblock {
  id: string;
  // The Epic's `blockedBy` with every deleted id removed.
  blockedBy: string[];
}

export interface DropSourceIdea {
  id: string;
}

export interface DropSourceOutline {
  id: string;
}

/** Fields the deletion planner reads. Issue records satisfy this. */
export interface DeletionMember {
  id: string;
  kind: string;
  partOf?: string;
  stackedOn?: string;
  blockedBy?: string[];
  sourceIdea?: string | null;
  sourceOutline?: { outline: string } | null;
  story?: string;
}

export interface DeletionPlan {
  // The target plus everything transitively `partOf` it (the containment
  // closure), plus the reviews of every Story in that closure.
  deleteIds: string[];
  // Surviving branches whose `stackedOn` pointed into the delete set, spliced to
  // the deleted branch's own fork point.
  repoint: Repoint[];
  // Surviving Epics whose `blockedBy` had entries in the delete set removed.
  unblock: Unblock[];
  // Surviving Epics, root Stories, Tasks, and Outlines whose `sourceIdea` pointed into the delete set.
  dropSourceIdea: DropSourceIdea[];
  // Surviving Epics, Stories, and Tasks whose `sourceOutline` named a deleted outline.
  dropSourceOutline: DropSourceOutline[];
}

export interface RetainedWorktree {
  id: string;
  path: string;
}

// The outcome `remove()` returns once the plan has been applied.
export interface DeletionResult {
  deleted: string[];
  repointed: Repoint[];
  unblocked: Unblock[];
  droppedSourceIdea: DropSourceIdea[];
  droppedSourceOutline: DropSourceOutline[];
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

// How every surviving foreign reference into `deleteSet` resolves:
//   - Branch `stackedOn` (always within one Epic): spliced to the deleted
//     branch's own fork point, walking up until a surviving branch (or
//     `undefined` = Project trunk).
//   - Epic `blockedBy` (the only cross-container edge): the deleted ids are
//     dropped, no inheritance.
//   - Epic / root Story / Task / Outline `sourceIdea`: the field is cleared when
//     the Idea is deleted, no inheritance.
//   - Epic / Story / Task `sourceOutline`: the field is cleared when the outline
//     is deleted.
// `partOf` never needs repair: anything that points into the delete set via
// `partOf` is itself contained and therefore also deleted.
export function repairForeignReferences(
  issues: readonly DeletionMember[],
  deleteSet: ReadonlySet<string>,
): Pick<DeletionPlan, "repoint" | "unblock" | "dropSourceIdea" | "dropSourceOutline"> {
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
  const unblock: Unblock[] = [];
  const dropSourceIdea: DropSourceIdea[] = [];
  const dropSourceOutline: DropSourceOutline[] = [];
  for (const issue of issues) {
    if (deleteSet.has(issue.id)) continue;
    // Branch `stackedOn` splices within its Epic.
    if (issue.kind === "story" && issue.stackedOn && deleteSet.has(issue.stackedOn)) {
      repoint.push({ id: issue.id, to: survivingForkPoint(issue.stackedOn) });
    }
    // Epic `blockedBy` is the only cross-container edge; drop deleted ids.
    // Default at the access site so the pure planner tolerates in-memory epics
    // that were never parsed (fixtures may omit `blockedBy`).
    if (issue.kind === "epic" && (issue.blockedBy ?? []).some((dep) => deleteSet.has(dep))) {
      unblock.push({
        id: issue.id,
        blockedBy: (issue.blockedBy ?? []).filter((dep) => !deleteSet.has(dep)),
      });
    }
    if (
      (issue.kind === "epic" ||
        issue.kind === "story" ||
        issue.kind === "task" ||
        issue.kind === "outline") &&
      issue.sourceIdea &&
      deleteSet.has(issue.sourceIdea)
    ) {
      dropSourceIdea.push({ id: issue.id });
    }
    if (
      (issue.kind === "epic" || issue.kind === "story" || issue.kind === "task") &&
      issue.sourceOutline &&
      deleteSet.has(issue.sourceOutline.outline)
    ) {
      dropSourceOutline.push({ id: issue.id });
    }
  }

  return { repoint, unblock, dropSourceIdea, dropSourceOutline };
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
  for (const { id: bid, blockedBy } of plan.unblock) {
    const patch = patchOf.get(bid) ?? {};
    patch.blockedBy = blockedBy;
    patchOf.set(bid, patch);
  }
  for (const { id: bid } of plan.dropSourceIdea) {
    const patch = patchOf.get(bid) ?? {};
    patch.sourceIdea = null;
    patchOf.set(bid, patch);
  }
  for (const { id: bid } of plan.dropSourceOutline) {
    const patch = patchOf.get(bid) ?? {};
    patch.sourceOutline = null;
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
