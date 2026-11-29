import { join } from "path";
import { issuesDir } from "../config.js";
import { attachmentsDir } from "./attachment-paths.js";
import { effortOutlineDir, isEffortDirectory } from "./effort-store.js";

/**
 * An outline id names an Outline issue or an Effort. An Outline issue keeps
 * its draft files in its own directory and its mockup files in
 * `attachments/`; an Effort keeps both in its `outline/` directory.
 */

/** Directory holding the review-owned draft and its predated record. */
export function outlineDraftFilesDir(id: string): string {
  return isEffortDirectory(id) ? effortOutlineDir(id) : join(issuesDir, id);
}

/** Directory holding live replay bundles, their backups, and held captures. */
export function outlineMockupFilesDir(id: string): string {
  return isEffortDirectory(id) ? effortOutlineDir(id) : attachmentsDir(id);
}

export function outlineMockupFilePath(id: string, name: string): string {
  return join(outlineMockupFilesDir(id), name);
}
