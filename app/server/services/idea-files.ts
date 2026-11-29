import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { attachmentFilenames } from "./attachment-paths.js";
import type { Attachment, AttachmentBytes } from "./attachments.js";
import { IssueError } from "./errors.js";
import { ideaFilesDir, requireEffortDirectory } from "./effort-store.js";
import { serialize } from "./issues.js";
import {
  assertNamedFileBytes,
  assertSafeAttachmentName,
  existingNamedFile,
  listNamedFiles,
  namedFileMeta,
  openNamedFile,
  uniqueAttachmentBasename,
} from "./named-file-store.js";
import { assertStoreWritable } from "./store-read-only.js";

function missingIdeaFile(id: string, name: string): IssueError {
  return new IssueError("not_found", `idea file "${name}" not found on "${id}"`);
}

function requireIdeaFile(id: string, name: string): string {
  requireEffortDirectory(id);
  assertSafeAttachmentName(name, "idea file");
  const path = existingNamedFile(ideaFilesDir(id), name);
  if (!path) throw missingIdeaFile(id, name);
  return path;
}

/** List idea-file metadata under `issues/<effortId>/idea/`. */
export function listIdeaFiles(id: string): Attachment[] {
  requireEffortDirectory(id);
  return listNamedFiles(ideaFilesDir(id));
}

/** Read one idea file's metadata and bytes. */
export function getIdeaFile(id: string, name: string): Promise<AttachmentBytes> {
  return serialize(() => {
    requireEffortDirectory(id);
    assertSafeAttachmentName(name, "idea file");
    const opened = openNamedFile(ideaFilesDir(id), name);
    if (!opened) throw missingIdeaFile(id, name);
    return { meta: opened.meta, bytes: readFileSync(opened.path) };
  });
}

/** A taken basename is stored under the next free `name-N` suffix. */
export function putIdeaFile(
  id: string,
  name: string,
  bytes: Uint8Array,
): Promise<Attachment> {
  return serialize(() => {
    requireEffortDirectory(id);
    assertSafeAttachmentName(name, "idea file");
    assertNamedFileBytes(bytes, "idea file");
    const dir = ideaFilesDir(id);
    mkdirSync(dir, { recursive: true });
    const stored = uniqueAttachmentBasename(name, attachmentFilenames(dir));
    writeFileSync(join(dir, stored), bytes);
    return namedFileMeta(dir, stored);
  });
}

/** Delete one idea file. */
export function removeIdeaFile(id: string, name: string): Promise<void> {
  return serialize(() => {
    assertStoreWritable();
    const path = requireIdeaFile(id, name);
    rmSync(path);
  });
}
