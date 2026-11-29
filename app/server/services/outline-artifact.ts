import { latestOutlineVersion, saveDraftAsOutlineVersion } from "./effort-outline.js";
import { isEffortDirectory } from "./effort-store.js";
import { commitIssueBatch, readDescription, readOutlineOrThrow } from "./issues.js";
import { draftMatchesSavedBody } from "./outline-draft-store.js";

/**
 * The draft, accepted mockup directions, and outline check follow one set of
 * rules whether the outline id names an Outline issue or an Effort.
 */

/** Refuse an id that names neither an Outline issue nor an Effort. */
export function requireOutlineArtifact(id: string): void {
  if (!isEffortDirectory(id)) readOutlineOrThrow(id);
}

/** Latest saved body version of the outline `id` names. */
export function currentOutlineVersion(id: string): number {
  return isEffortDirectory(id) ? latestOutlineVersion(id) : readOutlineOrThrow(id).bodyVersion;
}

/**
 * Save the review-owned draft's body as the next version. A body that
 * matches the latest saved one is refused. The caller holds the store write.
 */
export function saveDraftAsNextVersion(id: string, draft: string): number {
  if (isEffortDirectory(id)) return saveDraftAsOutlineVersion(id, draft);
  const outline = readOutlineOrThrow(id);
  if (draft === readDescription(id)) throw draftMatchesSavedBody(id);
  const write = {
    issue: { ...outline, updatedAt: new Date().toISOString() },
    description: draft,
  };
  commitIssueBatch([write], []);
  return write.issue.bodyVersion;
}
