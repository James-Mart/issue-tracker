import { KIND_GET_FIELDS, type GetFieldSpec } from "./server/kind-fields.js";
import type { Issue, IssueDetail, IssueKind } from "./server/schemas.js";
import { deriveIssueField, type SnapshotDerivedField } from "./server/services/derive.js";
import {
  read,
  readComments,
  readDescription,
  readMigratedSnapshot,
  type IssueSnapshot,
} from "./server/services/issues.js";
import { reviewStatus } from "./server/services/review-lifecycle.js";
import { listSecretKeys } from "./server/services/secret-store.js";
import { openLinkedThreadRootIds } from "./server/services/thread-state.js";

type DetailOfKind<K extends IssueKind> = Extract<IssueDetail, { kind: K }>;

function isDetailOfKind<K extends IssueKind>(
  detail: IssueDetail,
  kind: K,
): detail is DetailOfKind<K> {
  return detail.kind === kind;
}

export function assertKind<K extends IssueKind>(expected: K, id: string): DetailOfKind<K> {
  const detail = read(id);
  if (!isDetailOfKind(detail, expected)) {
    throw new Error(`"${id}" is a ${detail.kind}, not a ${expected}`);
  }
  return detail;
}

/** Stored kind for a globally unique id; throws when no issue matches. */
export function resolveIssueKind(id: string): IssueKind {
  return read(id).kind;
}

export function formatGetValue(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value === "" ? null : value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

export function storedFieldValue(issue: Issue, field: string): unknown {
  return (issue as Record<string, unknown>)[field];
}

function fieldUsesSnapshot(kind: IssueKind, field: string): boolean {
  return !(
    (kind === "review" && field === "status") ||
    (kind === "project" && field === "secrets")
  );
}

const SNAPSHOT_DERIVED_FIELDS = new Set<string>(
  Object.entries(KIND_GET_FIELDS).flatMap(([kind, fields]) =>
    Object.entries(fields)
      .filter(
        ([name, spec]) =>
          spec.source === "derived" && fieldUsesSnapshot(kind as IssueKind, name),
      )
      .map(([name]) => name),
  ),
);

/**
 * Load one issue from a single store snapshot. On a miss, delegates to
 * `read(id)` / `assertKind` so Effort ids, unknown ids, and malformed records
 * surface their exact errors without re-scanning the store.
 */
export function readIssueFromSnapshot(
  id: string,
  expectedKind?: IssueKind,
): { issue: Issue; snapshot: IssueSnapshot } {
  const snapshot = readMigratedSnapshot();
  const issue = snapshot.byId.get(id);
  if (!issue) {
    const detail = expectedKind ? assertKind(expectedKind, id) : read(id);
    return { issue: detail, snapshot };
  }
  if (expectedKind && issue.kind !== expectedKind) {
    throw new Error(`"${id}" is a ${issue.kind}, not a ${expectedKind}`);
  }
  return { issue, snapshot };
}

function fieldSpec(kind: IssueKind, field: string): GetFieldSpec {
  const spec = (KIND_GET_FIELDS[kind] as Record<string, GetFieldSpec>)[field];
  if (!spec) {
    throw new Error(`unknown field "${field}" for ${kind}`);
  }
  return spec;
}

type GetReadContext =
  | { mode: "detail"; detail: IssueDetail }
  | { mode: "snapshot"; issue: Issue; snapshot: IssueSnapshot };

async function loadStoredReviewForStory(
  storyId: string,
  issues: readonly Issue[],
) {
  const { storedReviewForStory } = await import(
    "./server/services/reviews.js"
  );
  return storedReviewForStory(storyId, issues);
}

async function resolveSnapshotDerivedField(
  issue: Issue,
  field: string,
  snapshot: IssueSnapshot,
): Promise<string | null> {
  if (issue.kind === "story" && field === "worktree") {
    const { deriveStoryWorktree } = await import(
      "./server/services/derive-worktree.js"
    );
    return formatGetValue(await deriveStoryWorktree(issue, [...snapshot.issues]));
  }
  if (issue.kind === "story" && field === "behindMergeBase") {
    const { storyBehindMergeBase } = await import(
      "./server/services/merge-base-task.js"
    );
    return formatGetValue(await storyBehindMergeBase(issue.id, snapshot));
  }
  if (issue.kind === "story" && field === "mergeBaseRef") {
    const { storyMergeBaseRef } = await import(
      "./server/services/resolve-merge-base-ref.js"
    );
    return formatGetValue(await storyMergeBaseRef(issue.id, snapshot));
  }
  if (issue.kind === "story" && field === "reviewId") {
    return (await loadStoredReviewForStory(issue.id, snapshot.issues))?.id ?? null;
  }
  if (issue.kind === "task" && field === "openLinkedThreadRoots") {
    const review = await loadStoredReviewForStory(issue.partOf, snapshot.issues);
    const ids = review
      ? openLinkedThreadRootIds(readComments(review.id).threads, issue.id)
      : [];
    return ids.length === 0 ? null : ids.join("\n");
  }
  return formatGetValue(
    deriveIssueField(snapshot, issue, field as SnapshotDerivedField),
  );
}

async function resolveGetField(
  field: string,
  spec: GetFieldSpec,
  ctx: GetReadContext,
): Promise<string | null> {
  const issue = ctx.mode === "detail" ? ctx.detail : ctx.issue;
  if (spec.source === "description") {
    const description =
      ctx.mode === "detail" ? ctx.detail.description : readDescription(issue.id);
    return formatGetValue(description);
  }
  if (spec.source === "stored") {
    return formatGetValue(storedFieldValue(issue, spec.storeAs ?? field));
  }
  if (ctx.mode === "snapshot") {
    return resolveSnapshotDerivedField(ctx.issue, field, ctx.snapshot);
  }
  if (issue.kind === "review" && field === "status") {
    return reviewStatus(issue);
  }
  if (issue.kind === "project" && field === "secrets") {
    const keys = listSecretKeys(issue.id);
    return keys.length === 0 ? null : keys.join("\n");
  }
  throw new Error(`derived field "${field}" for ${issue.kind} requires a snapshot`);
}

export async function kindGetValue(
  kind: IssueKind,
  id: string,
  field: string,
): Promise<string | null> {
  const spec = fieldSpec(kind, field);
  if (spec.source === "derived" && fieldUsesSnapshot(kind, field)) {
    const { issue, snapshot } = readIssueFromSnapshot(id, kind);
    return resolveGetField(field, spec, { mode: "snapshot", issue, snapshot });
  }
  return resolveGetField(field, spec, { mode: "detail", detail: assertKind(kind, id) });
}

export async function bareGetValue(
  id: string,
  field: string,
): Promise<string | null> {
  if (SNAPSHOT_DERIVED_FIELDS.has(field)) {
    const { issue, snapshot } = readIssueFromSnapshot(id);
    return resolveGetField(field, fieldSpec(issue.kind, field), {
      mode: "snapshot",
      issue,
      snapshot,
    });
  }
  const detail = read(id);
  return resolveGetField(field, fieldSpec(detail.kind, field), {
    mode: "detail",
    detail,
  });
}
