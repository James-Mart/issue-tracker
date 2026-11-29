import { existsSync, readdirSync, readFileSync } from "fs";
import { basename, join, relative } from "path";
import { IssueError } from "./errors.js";
import { effortDir } from "./effort-store.js";
import { replaceFileAtomically } from "./issues-store-lock.js";

const RECORD_FILES = ["root.json", "issue.json", "review.json"] as const;

// Uploaded idea files and outline version markdown are not issue records.
const SKIP_AT_ROOT = new Set(["idea", "outline"]);

export type ContainedIssueRecord = {
  id: string;
  filePath: string;
  fileName: (typeof RECORD_FILES)[number];
  raw: Record<string, unknown>;
};

function readJsonObject(filePath: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new IssueError("validation", `invalid ${label}: ${detail}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new IssueError("validation", `invalid ${label}`);
  }
  return parsed as Record<string, unknown>;
}

function recordId(
  raw: Record<string, unknown>,
  directoryId: string,
  fileName: (typeof RECORD_FILES)[number],
  label: string,
): string {
  // A review lives at items/<storyId>/review/review.json, so its id is the
  // record's id rather than the directory name.
  if (fileName === "review.json") {
    if (typeof raw.id !== "string" || raw.id.length === 0) {
      throw new IssueError("validation", `${label} is missing id`);
    }
    return raw.id;
  }
  if (typeof raw.id === "string" && raw.id !== directoryId) {
    throw new IssueError(
      "validation",
      `${label} id "${raw.id}" does not match directory name`,
    );
  }
  return directoryId;
}

function walk(
  effortRoot: string,
  dir: string,
  found: ContainedIssueRecord[],
  seen: Set<string>,
): void {
  for (const fileName of RECORD_FILES) {
    const filePath = join(dir, fileName);
    if (!existsSync(filePath)) continue;
    const label = relative(effortRoot, filePath);
    const raw = readJsonObject(filePath, label);
    const id = recordId(raw, basename(dir), fileName, label);
    if (seen.has(id)) {
      throw new IssueError("validation", `duplicate issue id "${id}" in effort`);
    }
    seen.add(id);
    found.push({ id, filePath, fileName, raw });
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (dir === effortRoot && SKIP_AT_ROOT.has(entry.name)) continue;
    walk(effortRoot, join(dir, entry.name), found, seen);
  }
}

/** Issue records nested under an Effort: roots, items, and their reviews. */
export function containedIssueRecords(effortId: string): ContainedIssueRecord[] {
  const root = effortDir(effortId);
  const found: ContainedIssueRecord[] = [];
  walk(root, root, found, new Set());
  return found;
}

export function writeContainedArchived(
  records: readonly ContainedIssueRecord[],
  archived: boolean,
): void {
  for (const record of records) {
    if (record.raw.archived === archived) continue;
    const next = { ...record.raw, archived };
    replaceFileAtomically(record.filePath, `${JSON.stringify(next, null, 2)}\n`);
  }
}
