import { existsSync, mkdirSync, readFileSync } from "fs";
import { join } from "path";
import { issuesDir } from "../config.js";
import { parseEffort, type Effort } from "../schemas/effort.js";
import { IssueError } from "./errors.js";
import { replaceFileAtomically } from "./issues-store-lock.js";
import { ensurePullRequestMergePolicyRewritten } from "./merge-policy-pull-request.js";
import { storeDirectoryNames } from "./store-directories.js";
import { assertStoreWritable } from "./store-read-only.js";

export function effortDir(id: string): string {
  return join(issuesDir, id);
}

export function effortJsonPath(id: string): string {
  return join(effortDir(id), "effort.json");
}

export function ideaTextPath(id: string): string {
  return join(effortDir(id), "idea.md");
}

export function notesTextPath(id: string): string {
  return join(effortDir(id), "notes.md");
}

/** Idea attachments, images included, for one Effort. Not `attachments/`. */
export function ideaFilesDir(id: string): string {
  return join(effortDir(id), "idea");
}

/**
 * Saved outline bodies, the pending draft, and accepted mockup
 * directions for one Effort.
 */
export function effortOutlineDir(id: string): string {
  return join(effortDir(id), "outline");
}

export function ideaFilePath(id: string, name: string): string {
  return join(ideaFilesDir(id), name);
}

/** Work roots of one Effort, one directory per root holding `root.json`. */
export function effortRootsDir(id: string): string {
  return join(effortDir(id), "roots");
}

/** Stories and Tasks of one Effort, one directory per item holding `issue.json`. */
export function effortItemsDir(id: string): string {
  return join(effortDir(id), "items");
}

/** A store directory that holds an Effort rather than an issue.json record. */
export function isEffortDirectory(id: string): boolean {
  return existsSync(effortJsonPath(id)) && !existsSync(join(effortDir(id), "issue.json"));
}

export function assertIssueNotEffort(id: string): void {
  if (isEffortDirectory(id)) {
    throw new IssueError("validation", `"${id}" is an Effort`);
  }
}

export function requireEffortDirectory(id: string): void {
  if (!isEffortDirectory(id)) {
    throw new IssueError("not_found", `unknown effort "${id}"`);
  }
}

export function effortIds(): string[] {
  return storeDirectoryNames().filter((id) => isEffortDirectory(id));
}

/** Issue ids plus Effort directory names — both occupy one directory in the store. */
export function idsOccupyingStore(issueIds: Iterable<string>): Set<string> {
  const taken = new Set(issueIds);
  for (const id of effortIds()) taken.add(id);
  return taken;
}

export function readEffort(id: string): Effort {
  requireEffortDirectory(id);
  // An effort read can be the first load of the store, before `list` runs
  // migrations. Rewrite the retired policy before this parse.
  ensurePullRequestMergePolicyRewritten();
  const text = readFileSync(effortJsonPath(id), "utf8");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new IssueError("validation", `invalid effort.json: ${detail}`);
  }
  const parsed = parseEffort(raw);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  if (parsed.effort.id !== id) {
    throw new IssueError(
      "validation",
      `effort.json id "${parsed.effort.id}" does not match directory name`,
    );
  }
  return parsed.effort;
}

/**
 * Every Effort whose effort.json parses. The file is hand-editable, so a
 * malformed one is logged and skipped rather than stalling a pass over all
 * Efforts.
 */
export function readableEfforts(): Effort[] {
  return effortIds().flatMap((id) => {
    try {
      return [readEffort(id)];
    } catch (err) {
      if (!(err instanceof IssueError) || err.code !== "validation") throw err;
      console.error(`skipping effort "${id}": ${err.message}`);
      return [];
    }
  });
}

export function readIdeaText(id: string): string {
  const path = ideaTextPath(id);
  if (!existsSync(path)) {
    throw new IssueError("validation", `effort "${id}" is missing idea.md`);
  }
  return readFileSync(path, "utf8");
}

function effortRecordText(effort: Effort): string {
  return `${JSON.stringify(effort, null, 2)}\n`;
}

export function writeEffort(effort: Effort, ideaText?: string): void {
  assertStoreWritable();
  mkdirSync(effortDir(effort.id), { recursive: true });
  replaceFileAtomically(effortJsonPath(effort.id), effortRecordText(effort));
  if (ideaText !== undefined) {
    replaceFileAtomically(ideaTextPath(effort.id), ideaText);
  }
}

export function writeIdeaText(id: string, ideaText: string): void {
  assertStoreWritable();
  requireEffortDirectory(id);
  replaceFileAtomically(ideaTextPath(id), ideaText);
}

/** The human's freeform notes on an Effort; an Effort without notes.md has none. */
export function readNotesText(id: string): string {
  const path = notesTextPath(id);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function writeNotesText(id: string, notesText: string): void {
  assertStoreWritable();
  requireEffortDirectory(id);
  replaceFileAtomically(notesTextPath(id), notesText);
}
