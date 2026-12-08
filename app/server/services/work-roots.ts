import { mkdirSync } from "fs";
import { join } from "path";
import { nextSiblingOrder } from "../order.js";
import { parseIssue, type Issue, type MergePolicy } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import { effortRoots } from "../scope.js";
import { SLUG_RE } from "../slug.js";
import { decomposerModels } from "./decomposer-models.js";
import { effortRootsDir, idsOccupyingStore, readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { replaceFileAtomically } from "./issues-store-lock.js";
import { readAll, serialize } from "./issues.js";
import { pinBaseModel } from "./model-pins.js";
import { assertStoreWritable } from "./store-read-only.js";
import { workRootRecordText, type RootIssue } from "./work-root-record.js";

export interface CreatedWorkRoot {
  id: string;
  mergeBase?: string;
  mergePolicy?: MergePolicy;
}

/** The Effort's work root `rootId`. Any other id is refused. */
export function requireEffortRoot(
  issues: Issue[],
  effortId: string,
  rootId: string,
): RootIssue {
  const root = effortRoots(issues, effortId).find((candidate) => candidate.id === rootId);
  if (!root) {
    throw new IssueError(
      "validation",
      `"${rootId}" is not a work root of effort "${effortId}"`,
    );
  }
  return root;
}

/**
 * The family a model id names: its first hyphen-separated word, or the second
 * when the id starts with `claude`. `claude-opus-5-5` gives `opus` and
 * `gemini-4-neon` gives `gemini`.
 */
export function modelFamily(modelId: string): string {
  const words = modelId.split("-");
  const family = words[0] === "claude" ? words[1] : words[0];
  if (!family) {
    throw new IssueError("validation", `model id "${modelId}" names no model family`);
  }
  return family;
}

/**
 * The family a stored model value contributes to a work root id. A pin is
 * read through the base model {@link pinBaseModel} supplies; a legacy catalog
 * id, which is not a pin, is read as that id.
 */
export function modelFamilyOf(storedModelId: string): string {
  return modelFamily(pinBaseModel(storedModelId) ?? storedModelId);
}

/**
 * The id the tracker assigns the Effort's next work root, and the work root
 * count to store on the Effort with it. The id is `<effortId>-<X>-<family>`,
 * or `<effortId>-<X>` while the model that shapes the work root is not known
 * yet. X follows the Effort's count of every work root it has had, so a
 * number is never used twice, and a number whose id is taken in the store is
 * skipped.
 */
export function nextWorkRootName(
  effort: Effort,
  issues: Issue[],
  family: string | undefined,
): { id: string; workRootCount: number } {
  const taken = idsOccupyingStore(issues.map((issue) => issue.id));
  // `apply` and a pull request review write a work root without counting it,
  // so the work roots the Effort holds are a floor under the stored count.
  let number = Math.max(effort.workRootCount ?? 0, effortRoots(issues, effort.id).length);
  let id: string;
  do {
    number += 1;
    const numbered = `${effort.id}-${number}`;
    id = family === undefined ? numbered : withModelFamily(numbered, family);
  } while (taken.has(id));
  return { id, workRootCount: number };
}

/** Whether `rootId` is `<effortId>-<X>`: a work root id still waiting for its model family. */
export function awaitsModelFamily(effortId: string, rootId: string): boolean {
  const prefix = `${effortId}-`;
  return rootId.startsWith(prefix) && /^\d+$/.test(rootId.slice(prefix.length));
}

/** `<effortId>-<X>-<family>`, the full id of the work root numbered `<effortId>-<X>`. */
export function withModelFamily(numberedId: string, family: string): string {
  return `${numberedId}-${family}`;
}

/**
 * Graph record for a new work root. Merge base and merge policy are the
 * Effort's at this moment, or those of `source` when the work root is derived
 * from it; later edits to either do not reach a root once stored.
 */
export function stampedWorkRoot(
  effort: Effort,
  id: string,
  issues: Issue[],
  now: string,
  source?: RootIssue,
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
  const mergeBase = source ? source.mergeBaseOverride : effort.mergeBase;
  const mergePolicy = source ? source.mergePolicy : effort.mergePolicy;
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
    ...(mergeBase !== undefined ? { mergeBaseOverride: mergeBase } : {}),
    ...(mergePolicy !== undefined ? { mergePolicy } : {}),
    ...(source ? { source: source.id } : {}),
  });
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  return parsed.issue as RootIssue;
}

/**
 * The empty work root a decomposition or derive of `effort` creates,
 * recording that the decomposition created it, and the work root count to
 * store on the Effort with it. Its id is the Effort's next work root name
 * with the primary decomposer's model family, or with none when a
 * `secondProposal` leaves the decomposer whose proposal Approve applies
 * unknown, and it is derived from `source` when one is given.
 */
export function decompositionRoot(
  effort: Effort,
  issues: Issue[],
  secondProposal: boolean,
  now: string,
  source?: RootIssue,
): { root: RootIssue; workRootCount: number } {
  const family = secondProposal ? undefined : modelFamilyOf(decomposerModels().primary);
  const { id, workRootCount } = nextWorkRootName(effort, issues, family);
  return {
    root: { ...stampedWorkRoot(effort, id, issues, now, source), createdByDecomposition: true },
    workRootCount,
  };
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
