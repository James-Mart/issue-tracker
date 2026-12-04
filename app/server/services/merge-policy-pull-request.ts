import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { issuesDir } from "../config.js";
import { replaceFileAtomically } from "./issues-store-lock.js";
import { refusesStoreWrites } from "./store-read-only.js";

const MIGRATION_FLAG = ".merge-policy-pull-request-rewritten";
const RETIRED_MERGE_POLICY = "pull-request";
const REPLACEMENT_MERGE_POLICY = "manual";

type RecordKind = "issue" | "effort" | "root";

interface ScanHit {
  id: string;
  jsonPath: string;
  kind: RecordKind;
  obj: Record<string, unknown> | null;
}

function flagPath(): string {
  return join(issuesDir, MIGRATION_FLAG);
}

export function pullRequestMergePolicyRewritten(): boolean {
  return existsSync(flagPath());
}

function markRewritten(): void {
  mkdirSync(issuesDir, { recursive: true });
  writeFileSync(flagPath(), "");
}

export interface PullRequestMergePolicyRewriteResult {
  updated: string[];
  skipped: boolean;
  /** Set when the marker was withheld because a retired value may remain. */
  incompleteReason?: string;
}

function readJsonObject(
  jsonPath: string,
): { obj: Record<string, unknown> } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { error: reason };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "not a JSON object" };
  }
  return { obj: raw as Record<string, unknown> };
}

function holdsRetiredPolicy(obj: Record<string, unknown>, kind: RecordKind): boolean {
  if (obj.mergePolicy !== RETIRED_MERGE_POLICY) return false;
  if (kind === "issue") return obj.kind === "project" || obj.kind === "root";
  return true;
}

function idMismatch(obj: Record<string, unknown>, id: string): boolean {
  return typeof obj.id === "string" && obj.id !== id;
}

function loadScannedRecord(id: string, jsonPath: string, kind: RecordKind): ScanHit {
  const read = readJsonObject(jsonPath);
  return { id, jsonPath, kind, obj: "obj" in read ? read.obj : null };
}

function scan(): ScanHit[] {
  if (!existsSync(issuesDir)) return [];
  const hits: ScanHit[] = [];
  for (const id of readdirSync(issuesDir)) {
    const dir = join(issuesDir, id);
    let dirStat;
    try {
      dirStat = statSync(dir);
    } catch {
      continue;
    }
    if (!dirStat.isDirectory()) continue;

    const issuePath = join(dir, "issue.json");
    if (existsSync(issuePath)) hits.push(loadScannedRecord(id, issuePath, "issue"));

    const effortPath = join(dir, "effort.json");
    if (existsSync(effortPath)) hits.push(loadScannedRecord(id, effortPath, "effort"));

    const rootsDir = join(dir, "roots");
    if (!existsSync(rootsDir)) continue;
    let rootsStat;
    try {
      rootsStat = statSync(rootsDir);
    } catch {
      continue;
    }
    if (!rootsStat.isDirectory()) continue;
    for (const rootId of readdirSync(rootsDir)) {
      const rootDir = join(rootsDir, rootId);
      let rootStat;
      try {
        rootStat = statSync(rootDir);
      } catch {
        continue;
      }
      if (!rootStat.isDirectory()) continue;
      const rootPath = join(rootDir, "root.json");
      if (!existsSync(rootPath)) continue;
      hits.push(loadScannedRecord(rootId, rootPath, "root"));
    }
  }
  return hits;
}

/**
 * One-shot: rewrite stored `mergePolicy` `"pull-request"` to `"manual"` on
 * project `issue.json`, `effort.json`, and work-root `root.json`. The key
 * stays, so an explicit override does not become inheritance. Runs before
 * schema parse of those records; later calls no-op once the marker exists.
 *
 * The marker is written only when every candidate file was readable and none
 * still store `"pull-request"`. An incomplete run leaves the marker unset so
 * the next load retries, and does not throw.
 */
export function ensurePullRequestMergePolicyRewritten(): PullRequestMergePolicyRewriteResult {
  if (pullRequestMergePolicyRewritten()) return { updated: [], skipped: true };
  if (refusesStoreWrites()) return { updated: [], skipped: true };

  if (!existsSync(issuesDir)) {
    markRewritten();
    return { updated: [], skipped: false };
  }

  const hits = scan();
  const updated: string[] = [];
  const unreadable: string[] = [];
  const leftover: string[] = [];

  for (const entry of hits) {
    if (!entry.obj) {
      unreadable.push(entry.id);
      continue;
    }
    if (!holdsRetiredPolicy(entry.obj, entry.kind)) continue;
    // Skip id/directory mismatches — must not create a sibling directory.
    if (idMismatch(entry.obj, entry.id)) {
      leftover.push(entry.id);
      continue;
    }
    entry.obj.mergePolicy = REPLACEMENT_MERGE_POLICY;
    replaceFileAtomically(entry.jsonPath, `${JSON.stringify(entry.obj, null, 2)}\n`);
    updated.push(entry.id);
  }

  if (unreadable.length > 0 || leftover.length > 0) {
    const parts: string[] = [];
    if (leftover.length > 0) {
      parts.push(`still have mergePolicy pull-request: ${leftover.join(", ")}`);
    }
    if (unreadable.length > 0) {
      parts.push(`unreadable record: ${unreadable.join(", ")}`);
    }
    return { updated, skipped: false, incompleteReason: parts.join("; ") };
  }

  markRewritten();
  return { updated, skipped: false };
}
