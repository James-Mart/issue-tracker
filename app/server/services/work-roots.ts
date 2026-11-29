import { mkdirSync } from "fs";
import { join } from "path";
import { nextSiblingOrder } from "../order.js";
import type { MergePolicy } from "../schemas.js";
import { workRootRecordSchema } from "../schemas/work-root.js";
import { SLUG_RE } from "../slug.js";
import { effortRootsDir, idsOccupyingStore, readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { replaceFileAtomically } from "./issues-store-lock.js";
import { readAll, serialize } from "./issues.js";
import { assertStoreWritable } from "./store-read-only.js";

export interface CreatedWorkRoot {
  id: string;
  mergeBase?: string;
  mergePolicy?: MergePolicy;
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
    if (!SLUG_RE.test(input.id)) {
      throw new IssueError(
        "validation",
        `work root id "${input.id}" must be kebab-case (lowercase letters and digits, single hyphens)`,
      );
    }
    const { issues } = readAll();
    if (idsOccupyingStore(issues.map((issue) => issue.id)).has(input.id)) {
      throw new IssueError("validation", `issue id "${input.id}" is already in the store`);
    }
    const now = new Date().toISOString();
    const record = workRootRecordSchema.parse({
      id: input.id,
      mergeBase: effort.mergeBase,
      mergePolicy: effort.mergePolicy,
      archived: effort.archived,
      order: nextSiblingOrder(issues, "root", effort.partOf, undefined),
      createdAt: now,
      updatedAt: now,
    });
    const dir = join(effortRootsDir(effortId), record.id);
    mkdirSync(dir, { recursive: true });
    replaceFileAtomically(join(dir, "root.json"), `${JSON.stringify(record, null, 2)}\n`);
    return { id: record.id, mergeBase: record.mergeBase, mergePolicy: record.mergePolicy };
  });
}
