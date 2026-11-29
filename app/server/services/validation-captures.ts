import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import type { Issue } from "../schemas.js";
import { attachmentFilenames } from "./attachment-paths.js";
import type { Attachment, AttachmentBytes } from "./attachments.js";
import { IssueError } from "./errors.js";
import { requireKindCapability, serialize } from "./issues.js";
import { issueDir } from "./issues-file.js";
import { formatNamedFilesSection } from "./summary.js";
import {
  assertNamedFileBytes,
  assertSafeAttachmentName,
  listNamedFiles,
  openNamedFile,
  uniqueAttachmentBasename,
} from "./named-file-store.js";

/** Absolute path of an item's `validation/` folder, beside `attachments/`. */
export function validationDir(id: string): string {
  return join(issueDir(id), "validation");
}

/** Absolute on-disk path for `<item directory>/validation/<name>`. */
export function validationPath(id: string, name: string): string {
  return join(validationDir(id), name);
}

function requireValidationItem(id: string): Issue {
  return requireKindCapability(id, "validationCaptures");
}

function withValidationOp<T>(
  id: string,
  name: string,
  fn: (dir: string) => T,
): Promise<T> {
  return serialize(() => {
    requireValidationItem(id);
    assertSafeAttachmentName(name, "validation capture");
    return fn(validationDir(id));
  });
}

function captureNotFound(id: string, name: string): IssueError {
  return new IssueError(
    "not_found",
    `validation capture "${name}" not found on "${id}"`,
  );
}

/** List validation-capture metadata. Empty when the folder is absent. */
export function listValidationCaptures(id: string): Attachment[] {
  requireValidationItem(id);
  return listNamedFiles(validationDir(id));
}

/**
 * Store a capture in the item's `validation/` folder. Story and Task only.
 * A taken basename is left in place; the new bytes land under the next free
 * suffixed name. Returns that stored name.
 */
export function attachValidation(
  itemId: string,
  name: string,
  bytes: Uint8Array,
): Promise<{ name: string }> {
  return withValidationOp(itemId, name, (dir) => {
    assertNamedFileBytes(bytes, "validation capture");
    mkdirSync(dir, { recursive: true });
    const stored = uniqueAttachmentBasename(name, attachmentFilenames(dir));
    writeFileSync(join(dir, stored), bytes);
    return { name: stored };
  });
}

/** Read one validation capture's metadata and bytes. */
export function getValidationCapture(
  id: string,
  name: string,
): Promise<AttachmentBytes> {
  return withValidationOp(id, name, (dir) => {
    const opened = openNamedFile(dir, name);
    if (!opened) throw captureNotFound(id, name);
    return { meta: opened.meta, bytes: readFileSync(opened.path) };
  });
}

/** `Validation:` lines for `issue view`. Empty when the item has no captures. */
export function formatValidationSection(
  id: string,
  captures: { name: string; size: number }[],
): string[] {
  return formatNamedFilesSection(
    "Validation:",
    captures.map((capture) => ({
      name: capture.name,
      size: capture.size,
      path: validationPath(id, capture.name),
    })),
  );
}
