import type { ProjectEffortRow } from "@server/services/cockpit-efforts";
import { newestEffortFirst, newestMergeFirst } from "./cockpit-efforts";
import {
  artifactFiltersAreDefault,
  effortMatchesArtifactFilters,
  type ArtifactFilters,
} from "./structure-artifact-filters";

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

/**
 * Sections after the artifact chips. Every chip on any leaves the rows as they
 * are; any other selection keeps a row only when it matches every chip.
 */
export function structureSectionsForArtifactFilters(
  rows: readonly ProjectEffortRow[],
  filters: ArtifactFilters,
): { sections: StructureEffortSections; filtering: boolean } {
  const filtering = !artifactFiltersAreDefault(filters);
  const matching = filtering
    ? rows.filter((row) => effortMatchesArtifactFilters(row.artifacts, filters))
    : rows;
  return { sections: structureEffortSections(matching), filtering };
}
