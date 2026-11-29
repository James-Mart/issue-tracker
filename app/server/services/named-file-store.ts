import { existsSync, readdirSync, statSync, type Stats } from "fs";
import { basename, join } from "path";
import mime from "mime";
import { IssueError } from "./errors.js";
import { assertStoreWritable } from "./store-read-only.js";
import { firstFreeSuffixedName } from "./slug.js";

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

function splitBasename(name: string): { stem: string; ext: string } {
  const lastDot = name.lastIndexOf(".");
  if (lastDot <= 0) return { stem: name, ext: "" };
  return { stem: name.slice(0, lastDot), ext: name.slice(lastDot) };
}

export function assertSafeAttachmentName(name: string, label = "attachment"): void {
  if (
    !name ||
    name.includes("\0") ||
    name.includes("/") ||
    name.includes("\\") ||
    name === "." ||
    name === ".." ||
    basename(name) !== name
  ) {
    throw new IssueError("validation", `unsafe ${label} name "${name}"`);
  }
}

/** Collision-free basename among `taken` (stem + last extension). */
export function uniqueAttachmentBasename(
  requested: string,
  taken: Iterable<string>,
): string {
  const { stem, ext } = splitBasename(requested);
  return firstFreeSuffixedName(stem, ext, taken);
}

function fileMeta(name: string, st: Stats): {
  name: string;
  size: number;
  mtime: string;
  mime: string;
} {
  return {
    name,
    size: st.size,
    mtime: st.mtime.toISOString(),
    // Unknown extensions still download; octet-stream is that response's Content-Type.
    mime: mime.lookup(name) || "application/octet-stream",
  };
}

export function namedFileMeta(dir: string, name: string): ReturnType<typeof fileMeta> {
  return fileMeta(name, statSync(join(dir, name)));
}

export function listNamedFiles(dir: string): ReturnType<typeof fileMeta>[] {
  if (!existsSync(dir)) return [];
  const listed = [];
  for (const name of readdirSync(dir).sort()) {
    const st = statSync(join(dir, name));
    if (st.isFile()) listed.push(fileMeta(name, st));
  }
  return listed;
}

function statRegularFile(
  dir: string,
  name: string,
): { path: string; st: Stats } | null {
  const path = join(dir, name);
  let st: Stats;
  try {
    st = statSync(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw err;
  }
  if (!st.isFile()) return null;
  return { path, st };
}

/** Path and metadata from one stat, or null when the name is missing or not a file. */
export function openNamedFile(
  dir: string,
  name: string,
): { path: string; meta: ReturnType<typeof fileMeta> } | null {
  const opened = statRegularFile(dir, name);
  if (!opened) return null;
  return { path: opened.path, meta: fileMeta(name, opened.st) };
}

/** Absolute path of a regular file in `dir`, or null when it is missing. */
export function existingNamedFile(dir: string, name: string): string | null {
  return statRegularFile(dir, name)?.path ?? null;
}

export function assertNamedFileBytes(bytes: Uint8Array, label = "attachment"): void {
  assertStoreWritable();
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new IssueError(
      "validation",
      `${label} exceeds ${MAX_ATTACHMENT_BYTES} byte limit`,
    );
  }
}
