import type { ProjectEffortRow } from "@server/services/cockpit-efforts";
import { newestEffortFirst, newestMergeFirst } from "./cockpit-efforts";

export type StructureEffortSections = {
  efforts: ProjectEffortRow[];
  ideas: ProjectEffortRow[];
  merged: ProjectEffortRow[];
};

function hasOutlineWorkOrReview(row: ProjectEffortRow): boolean {
  return row.artifacts.outline || row.artifacts.work || row.artifacts.codeReview;
}

/**
 * Efforts (unmerged, with outline, work, or code review), Ideas (unmerged,
 * with none of those), and Merged. Archive does not choose the section.
 */
export function structureEffortSections(
  rows: readonly ProjectEffortRow[],
): StructureEffortSections {
  const efforts: ProjectEffortRow[] = [];
  const ideas: ProjectEffortRow[] = [];
  const merged: ProjectEffortRow[] = [];
  for (const row of rows) {
    if (row.merged) merged.push(row);
    else if (hasOutlineWorkOrReview(row)) efforts.push(row);
    else ideas.push(row);
  }
  efforts.sort(newestEffortFirst);
  ideas.sort(newestEffortFirst);
  merged.sort(newestMergeFirst);
  return { efforts, ideas, merged };
}
