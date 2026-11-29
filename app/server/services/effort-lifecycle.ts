import type { Issue } from "../schemas.js";
import { checkIntegrity } from "./integrity.js";
import {
  applyDeletionPlan,
  expandDeletionSet,
  repairForeignReferences,
  type DeletionMember,
  type DeletionPlan,
  type DeletionResult,
} from "./deletion.js";
import {
  containedIssueRecords,
  type ContainedIssueRecord,
} from "./effort-contents.js";
import { requireEffortDirectory } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { prepareDeletionSideEffects } from "./deletion-side-effects.js";
import { commitIssueBatch, readAll, serialize } from "./issues.js";
import { assertStoreWritable } from "./store-read-only.js";

function optionalId(id: string, field: string, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0) {
    throw new IssueError("validation", `${field} on "${id}" must be an issue id`);
  }
  return value;
}

function deletionMember(record: ContainedIssueRecord): DeletionMember {
  const raw = record.raw;
  if ("kind" in raw && typeof raw.kind !== "string") {
    throw new IssueError(
      "validation",
      `${record.fileName} for "${record.id}" has a non-string kind`,
    );
  }
  const kind =
    typeof raw.kind === "string"
      ? raw.kind
      : record.fileName === "issue.json"
        ? undefined
        : record.fileName === "review.json"
          ? "review"
          : "root";
  if (!kind) {
    throw new IssueError("validation", `issue.json for "${record.id}" is missing kind`);
  }
  let blockedBy: string[] | undefined;
  if (raw.blockedBy !== undefined) {
    if (
      !Array.isArray(raw.blockedBy) ||
      raw.blockedBy.some((item) => typeof item !== "string" || item.length === 0)
    ) {
      throw new IssueError("validation", `blockedBy on "${record.id}" must be issue ids`);
    }
    blockedBy = raw.blockedBy;
  }
  let sourceOutline: { outline: string } | undefined;
  if (raw.sourceOutline !== undefined) {
    const outline =
      raw.sourceOutline && typeof raw.sourceOutline === "object" && !Array.isArray(raw.sourceOutline)
        ? (raw.sourceOutline as { outline?: unknown }).outline
        : undefined;
    if (typeof outline !== "string" || outline.length === 0) {
      throw new IssueError("validation", `sourceOutline on "${record.id}" must name an outline`);
    }
    sourceOutline = { outline };
  }
  return {
    id: record.id,
    kind,
    partOf: optionalId(record.id, "partOf", raw.partOf),
    stackedOn: optionalId(record.id, "stackedOn", raw.stackedOn),
    blockedBy,
    sourceIdea: optionalId(record.id, "sourceIdea", raw.sourceIdea),
    sourceOutline,
    story: optionalId(record.id, "story", raw.story),
  };
}

// Directory records are not in the issue graph. Their ids join the graph for
// the same foreign-reference repair Project delete uses. A graph issue whose
// `partOf` chain reaches the Effort or one of those records is deleted with
// them, as is a review of a deleted Story.
function planEffortDeletion(
  issues: readonly Issue[],
  effortId: string,
  contained: readonly ContainedIssueRecord[],
): DeletionPlan {
  const graphIds = new Set(issues.map((issue) => issue.id));
  for (const record of contained) {
    if (record.id === effortId || graphIds.has(record.id)) {
      throw new IssueError(
        "validation",
        `issue id "${record.id}" is already in the store`,
      );
    }
  }
  const members: DeletionMember[] = [
    ...issues,
    ...contained.map(deletionMember),
  ];
  const deleteSet = expandDeletionSet(members, [
    effortId,
    ...contained.map((record) => record.id),
  ]);
  return {
    deleteIds: [...deleteSet],
    ...repairForeignReferences(members, deleteSet),
  };
}

export async function removeEffort(id: string): Promise<DeletionResult> {
  requireEffortDirectory(id);
  const previewContained = containedIssueRecords(id);
  const graph = readAll().issues;
  const preview = planEffortDeletion(graph, id, previewContained);
  const kinds = new Map(graph.map((issue) => [issue.id, issue.kind]));
  const retainedWorktrees = await prepareDeletionSideEffects(preview.deleteIds, kinds);

  return serialize(() => {
    assertStoreWritable();
    requireEffortDirectory(id);
    const contained = containedIssueRecords(id);
    const { issues } = readAll();
    const plan = planEffortDeletion(issues, id, contained);
    const { survivors, persist } = applyDeletionPlan(issues, plan, new Date().toISOString());

    const problems = checkIntegrity(survivors);
    if (problems.length > 0) {
      throw new IssueError("validation", problems.map((p) => p.message).join("; "));
    }

    const graphIds = new Set(issues.map((issue) => issue.id));
    const directoryDeletes = [
      ...plan.deleteIds.filter((delId) => delId !== id && graphIds.has(delId)),
      id,
    ];
    commitIssueBatch(
      persist.map((issue) => ({ issue })),
      directoryDeletes,
    );

    return {
      deleted: [id, ...plan.deleteIds.filter((delId) => delId !== id)],
      repointed: plan.repoint,
      unblocked: plan.unblock,
      droppedSourceIdea: plan.dropSourceIdea,
      droppedSourceOutline: plan.dropSourceOutline,
      retainedWorktrees,
    };
  });
}
