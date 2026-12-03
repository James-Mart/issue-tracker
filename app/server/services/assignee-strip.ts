import { existsSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { issuesDir } from "../config.js";
import type { Issue } from "../schemas.js";
import { forEachOnDiskIssue } from "./scan-disk.js";

const STRIP_FLAG = ".assignee-stripped";

type Task = Extract<Issue, { kind: "task" }>;

function flagPath(): string {
  return join(issuesDir, STRIP_FLAG);
}

export function assigneeStripDone(): boolean {
  return existsSync(flagPath());
}

export function markAssigneeStripped(): void {
  mkdirSync(issuesDir, { recursive: true });
  writeFileSync(flagPath(), "");
}

export interface AssigneeStripResult {
  updated: string[];
  skipped: boolean;
}

// One-time: drop stored `assignee` from every Task issue.json.
// Subsequent calls are no-ops once the marker file exists.
export function ensureAssigneeStripped(
  persistTask: (issue: Task) => void,
): AssigneeStripResult {
  if (assigneeStripDone()) return { updated: [], skipped: true };

  const updated: string[] = [];
  for (const { id, raw, issue } of forEachOnDiskIssue()) {
    if (issue.kind !== "task") continue;
    if (!raw || typeof raw !== "object" || !("assignee" in raw)) continue;
    // Skip id/directory mismatches — persist keys by issue.id and must not
    // create a sibling directory for a drifted issue.json.
    if (issue.id !== id) continue;
    persistTask(issue);
    updated.push(id);
  }

  markAssigneeStripped();
  return { updated, skipped: false };
}
