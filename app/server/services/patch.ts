import type { Issue, IssuePatch } from "../schemas.js";
import { NON_CLEARABLE_MERGEABLE_KEYS } from "../fields.js";
import { IssueError } from "./errors.js";

export function validateNonClearablePatch(
  existing: Issue,
  patch: IssuePatch,
): void {
  for (const key of NON_CLEARABLE_MERGEABLE_KEYS) {
    if (key in patch && patch[key] === null) {
      if (key === "mergePolicy" && existing.kind !== "project") continue;
      throw new IssueError("validation", `${key} cannot be cleared`);
    }
  }
}

/**
 * Refuse patches to system-written fields. Queue fields may still be cleared
 * with `null`; the rest refuse all patches.
 */
export function validateSystemWrittenPatch(patch: IssuePatch): void {
  for (const field of [
    "workQueuedAt",
    "workQueuePosition",
    "workParkedAt",
    "workResumeNote",
  ] as const) {
    const value = patch[field];
    if (value !== undefined && value !== null) {
      throw new IssueError("validation", `${field} is system-written`);
    }
  }
  for (const field of [
    "releasedAt",
    "startRequestedAt",
    "source",
    "createdByDecomposition",
    "copiedFrom",
    "commitSyncCheck",
    "leftOut",
  ] as const) {
    if (patch[field] !== undefined) {
      throw new IssueError("validation", `${field} is system-written`);
    }
  }
}

/** A work root's title is its id and its Project is its Effort's. */
export function validateWorkRootPatch(existing: Issue, patch: IssuePatch): void {
  if (existing.kind !== "root") return;
  for (const field of ["title", "partOf"] as const) {
    if (patch[field] !== undefined) {
      throw new IssueError("validation", `${field} is fixed on a work root`);
    }
  }
}
