import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import type { Issue } from "../schemas.js";
import { attachmentFilenames, attachmentsDir } from "./attachment-paths.js";
import { IssueError } from "./errors.js";
import { requireKindCapability, serialize } from "./issues.js";
import {
  assertNamedFileBytes,
  assertSafeAttachmentName,
  existingNamedFile,
  listNamedFiles,
  namedFileMeta,
  openNamedFile,
  uniqueAttachmentBasename,
} from "./named-file-store.js";
import { requireOutlineArtifact } from "./outline-artifact.js";
import { outlineMockupFilesDir } from "./outline-artifact-paths.js";
import { assertOutlineAttachmentName } from "./outline-attachments.js";
import { assertStoreWritable } from "./store-read-only.js";

export { MAX_ATTACHMENT_BYTES } from "./named-file-store.js";
export { assertSafeAttachmentName, uniqueAttachmentBasename } from "./named-file-store.js";

export interface Attachment {
  name: string;
  size: number;
  mtime: string;
  mime: string;
}

export interface AttachmentBytes {
  meta: Attachment;
  bytes: Buffer;
}

export { attachmentPath } from "./attachment-paths.js";

function requireAttachable(id: string): Issue {
  return requireKindCapability(id, "attachments");
}

/** Outlines accept only their allow-listed names; every other attachable kind accepts any safe name. */
function assertWritableAttachmentName(issue: Issue, name: string): void {
  if (issue.kind === "outline") assertOutlineAttachmentName(name);
}

function withAttachmentOp<T>(
  id: string,
  name: string,
  fn: (dir: string, issue: Issue) => T,
): Promise<T> {
  return serialize(() => {
    const issue = requireAttachable(id);
    assertSafeAttachmentName(name);
    return fn(attachmentsDir(id), issue);
  });
}

function attachmentNotFound(id: string, name: string): IssueError {
  return new IssueError(
    "not_found",
    `attachment "${name}" not found on "${id}"`,
  );
}

function requireExistingAttachmentFile(
  dir: string,
  id: string,
  name: string,
): string {
  const path = existingNamedFile(dir, name);
  if (!path) throw attachmentNotFound(id, name);
  return path;
}

/** List attachment metadata under `issues/<id>/attachments/`. */
export function listAttachments(id: string): Attachment[] {
  requireAttachable(id);
  return listNamedFiles(attachmentsDir(id));
}

/** Read one attachment's metadata and bytes. */
export function getAttachment(
  id: string,
  name: string,
): Promise<AttachmentBytes> {
  return withAttachmentOp(id, name, (dir) => {
    const opened = openNamedFile(dir, name);
    if (!opened) throw attachmentNotFound(id, name);
    return {
      meta: opened.meta,
      bytes: readFileSync(opened.path),
    };
  });
}

/**
 * Store an attachment under a unique basename; creates the directory when
 * needed. An outline refuses a taken name instead, since a suffixed bundle
 * name would read as another direction.
 */
export function putAttachment(
  id: string,
  name: string,
  bytes: Uint8Array,
): Promise<Attachment> {
  return withAttachmentOp(id, name, (dir, issue) => {
    assertNamedFileBytes(bytes);
    assertWritableAttachmentName(issue, name);
    mkdirSync(dir, { recursive: true });
    const taken = attachmentFilenames(dir);
    if (issue.kind === "outline" && taken.includes(name)) {
      throw new IssueError(
        "conflict",
        `attachment "${name}" already exists on outline "${id}"`,
      );
    }
    const stored = uniqueAttachmentBasename(name, taken);
    writeFileSync(join(dir, stored), bytes);
    return namedFileMeta(dir, stored);
  });
}

/**
 * An outline's mockup file op. The outline is an Outline issue or an
 * Effort, and the name is one an outline holds.
 */
function withOutlineMockupFileOp<T>(
  outlineId: string,
  name: string,
  fn: (dir: string) => T,
): Promise<T> {
  return serialize(() => {
    requireOutlineArtifact(outlineId);
    assertSafeAttachmentName(name);
    assertOutlineAttachmentName(name);
    return fn(outlineMockupFilesDir(outlineId));
  });
}

/** Create or overwrite an outline's mockup file at the exact basename. */
export function replaceOutlineAttachment(
  outlineId: string,
  name: string,
  bytes: Uint8Array,
): Promise<Attachment> {
  return withOutlineMockupFileOp(outlineId, name, (dir) => {
    assertNamedFileBytes(bytes);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), bytes);
    return namedFileMeta(dir, name);
  });
}

/** Overwrite an existing attachment at the exact basename; refuses when missing. */
export function replaceAttachment(
  id: string,
  name: string,
  bytes: Uint8Array,
): Promise<Attachment> {
  return withAttachmentOp(id, name, (dir, issue) => {
    assertNamedFileBytes(bytes);
    assertWritableAttachmentName(issue, name);
    const path = requireExistingAttachmentFile(dir, id, name);
    writeFileSync(path, bytes);
    return namedFileMeta(dir, name);
  });
}

/** Create or replace an attachment from one upload. */
export function postAttachment(
  id: string,
  name: string,
  bytes: Uint8Array,
  opts?: { replace?: boolean },
): Promise<{ meta: Attachment; created: boolean }> {
  if (opts?.replace) {
    return replaceAttachment(id, name, bytes).then((meta) => ({
      meta,
      created: false,
    }));
  }
  return putAttachment(id, name, bytes).then((meta) => ({ meta, created: true }));
}

function deleteExistingAttachment(dir: string, id: string, name: string): void {
  assertStoreWritable();
  rmSync(requireExistingAttachmentFile(dir, id, name));
}

/** Delete one attachment file. */
export function removeAttachment(id: string, name: string): Promise<void> {
  return withAttachmentOp(id, name, (dir) => {
    deleteExistingAttachment(dir, id, name);
  });
}

/** Delete one of an outline's mockup files at the exact basename. */
export function removeOutlineAttachment(outlineId: string, name: string): Promise<void> {
  return withOutlineMockupFileOp(outlineId, name, (dir) => {
    deleteExistingAttachment(dir, outlineId, name);
  });
}
