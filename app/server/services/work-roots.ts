import { mkdirSync } from "fs";
import { join } from "path";
import { nextSiblingOrder } from "../order.js";
import { parseIssue, type Issue, type MergePolicy } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import { SLUG_RE } from "../slug.js";
import { effortRootsDir, idsOccupyingStore, readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { replaceFileAtomically } from "./issues-store-lock.js";
import { readAll, serialize } from "./issues.js";
import { assertStoreWritable } from "./store-read-only.js";
import { workRootRecordText, type RootIssue } from "./work-root-record.js";

export interface CreatedWorkRoot {
  id: string;
  mergeBase?: string;
  mergePolicy?: MergePolicy;
}

/**
 * Graph record for a new work root. Merge base and merge policy are the
 * Effort's at this moment; later Effort edits do not reach a root once stored.
 */
export function stampedWorkRoot(
  effort: Effort,
  id: string,
  issues: Issue[],
  now: string,
): RootIssue {
  if (!SLUG_RE.test(id)) {
    throw new IssueError(
      "validation",
      `work root id "${id}" must be kebab-case (lowercase letters and digits, single hyphens)`,
    );
  }
  if (idsOccupyingStore(issues.map((issue) => issue.id)).has(id)) {
    throw new IssueError("validation", `issue id "${id}" is already in the store`);
  }
  const parsed = parseIssue({
    id,
    kind: "root",
    partOf: effort.partOf,
    effort: effort.id,
    title: id,
    archived: effort.archived,
    order: nextSiblingOrder(issues, "root", effort.partOf, undefined),
    createdAt: now,
    updatedAt: now,
    ...(effort.mergeBase !== undefined ? { mergeBaseOverride: effort.mergeBase } : {}),
    ...(effort.mergePolicy !== undefined ? { mergePolicy: effort.mergePolicy } : {}),
  });
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  return parsed.issue as RootIssue;
}

/**
 * Mint a work root in an Effort. Its merge base and merge policy are the
 * Effort's at this moment; later Effort edits do not reach the root.
 */
export function createWorkRoot(
  effortId: string,
  input: { id: string },
): Promise<CreatedWorkRoot> {
  return serialize(() => {
    assertStoreWritable();
    const effort = readEffort(effortId);
    const { issues } = readAll();
    const root = stampedWorkRoot(effort, input.id, issues, new Date().toISOString());
    const dir = join(effortRootsDir(effortId), root.id);
    mkdirSync(dir, { recursive: true });
    replaceFileAtomically(join(dir, "root.json"), workRootRecordText(root));
    return {
      id: root.id,
      mergeBase: root.mergeBaseOverride,
      mergePolicy: root.mergePolicy,
    };
  });
}
