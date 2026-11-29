import { assertSlug, SLUG_PATTERN as SLUG } from "../slug.js";
import { attachmentFilenames } from "./attachment-paths.js";
import { IssueError } from "./errors.js";
import { outlineMockupFilesDir } from "./outline-artifact-paths.js";

/**
 * An outline holds three attachment shapes and refuses every other name:
 * a live replay bundle per accepted direction, a hidden backup of one, and a
 * held capture PNG. Only live bundles are directions.
 */

const LIVE_BUNDLE_RE = new RegExp(`^mockup-(${SLUG})\\.tar\\.gz$`);
const BACKUP_BUNDLE_RE = new RegExp(`^mockup-(${SLUG})\\.backup\\.tar\\.gz$`);
const HELD_CAPTURE_RE = new RegExp(`^mockup-${SLUG}-(phone|desktop)\\.png$`);

export function liveBundleName(directionId: string): string {
  return `mockup-${directionId}.tar.gz`;
}

export function backupBundleName(directionId: string): string {
  return `mockup-${directionId}.backup.tar.gz`;
}

/** The live-bundle basename for a direction id, or a refusal when it is not a slug. */
export function requireLiveBundleName(directionId: string): string {
  assertSlug(directionId, "direction id");
  return liveBundleName(directionId);
}

/** The direction a live bundle name carries, or null for any other name. */
export function liveBundleDirectionId(name: string): string | null {
  return LIVE_BUNDLE_RE.exec(name)?.[1] ?? null;
}

/** The direction a backup bundle name carries, or null for any other name. */
export function backupBundleDirectionId(name: string): string | null {
  return BACKUP_BUNDLE_RE.exec(name)?.[1] ?? null;
}

/** A held capture PNG, which is not a direction. */
export function isHeldCaptureName(name: string): boolean {
  return HELD_CAPTURE_RE.test(name);
}

/** Direction ids of the live replay bundles `outlineId` holds. */
export function liveReplayDirectionIds(outlineId: string): string[] {
  return attachmentFilenames(outlineMockupFilesDir(outlineId)).flatMap((name) => {
    const directionId = liveBundleDirectionId(name);
    return directionId === null ? [] : [directionId];
  });
}

export function isOutlineAttachmentName(name: string): boolean {
  return (
    LIVE_BUNDLE_RE.test(name) ||
    BACKUP_BUNDLE_RE.test(name) ||
    HELD_CAPTURE_RE.test(name)
  );
}

export function assertOutlineAttachmentName(name: string): void {
  if (isOutlineAttachmentName(name)) return;
  throw new IssueError(
    "validation",
    `attachment "${name}" is not allowed in an Effort's outline; an outline holds only ` +
      "mockup-<directionId>.tar.gz, mockup-<directionId>.backup.tar.gz, and " +
      "mockup-<directionId>-<stateSlug>-<viewport>.png",
  );
}
