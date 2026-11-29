import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { conversationsDir } from "../config.js";
import {
  parseDelegationEndRecord,
  parseDelegationRecord,
  type DelegationEndRecord,
  type DelegationRecord,
} from "../schemas.js";
import { replaceFileAtomically } from "./issues-store-lock.js";

export type ParsedDelegationLine =
  | { kind: "start"; record: DelegationRecord }
  | { kind: "end"; record: DelegationEndRecord };

function delegationsPathOf(id: string): string {
  return join(conversationsDir, id, "delegations.jsonl");
}

/**
 * Re-point start lines spawned for an old issue id at its new id. Every other
 * line, malformed ones included, is kept as written.
 */
export function retargetDelegationIssueIds(
  id: string,
  issueIds: ReadonlyMap<string, string>,
): void {
  const path = delegationsPathOf(id);
  if (!existsSync(path)) return;
  const lines = readFileSync(path, "utf8").split("\n");
  const next = lines.map((line) => {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return line;
    }
    const parsed = parseDelegationRecord(raw);
    if (!parsed.ok || parsed.record.issueId === undefined) return line;
    const issueId = issueIds.get(parsed.record.issueId);
    return issueId === undefined ? line : JSON.stringify({ ...(raw as object), issueId });
  });
  replaceFileAtomically(path, next.join("\n"));
}

/** Start and end lines in append order. Malformed lines are skipped. */
export function readDelegationLines(id: string): ParsedDelegationLine[] {
  const path = delegationsPathOf(id);
  if (!existsSync(path)) return [];
  const lines: ParsedDelegationLine[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const endParsed = parseDelegationEndRecord(raw);
    if (endParsed.ok) {
      lines.push({ kind: "end", record: endParsed.record });
      continue;
    }
    const startParsed = parseDelegationRecord(raw);
    if (startParsed.ok) {
      lines.push({ kind: "start", record: startParsed.record });
    }
  }
  return lines;
}
