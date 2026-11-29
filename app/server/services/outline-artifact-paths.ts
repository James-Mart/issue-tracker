import { join } from "path";
import { effortOutlineDir } from "./effort-store.js";

/** Directory holding an Effort's review-owned draft and its predated record. */
export function outlineDraftFilesDir(effortId: string): string {
  return effortOutlineDir(effortId);
}

/** Directory holding an Effort's live replay bundles, their backups, and held captures. */
export function outlineMockupFilesDir(effortId: string): string {
  return effortOutlineDir(effortId);
}

export function outlineMockupFilePath(effortId: string, name: string): string {
  return join(outlineMockupFilesDir(effortId), name);
}
