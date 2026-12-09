import { hasAttention, isWorkRootKind, kindHas } from "../kind.js";
import { parseIssue, type Issue, type IssueKind } from "../schemas.js";
import {
  STORY_RUNTIME_OPTIONAL_KEYS,
  TASK_RUNTIME_OPTIONAL_KEYS,
} from "../fields.js";
import type {
  ApplyDoc,
  DesiredIssue,
  EffortApplyDoc,
  StoryApplyDoc,
} from "./apply-schema.js";
import {
  flattenEffortDoc,
  flattenStoryDoc,
  isStoryDoc,
  missingEffortApplyError,
  storyNotInEffortError,
} from "./apply-schema.js";
import {
  commitIssueBatch,
  ensureMigrations,
  onDiskHasUnknownKeys,
  readAll,
  readDescription,
  serialize,
  type IssueWrite,
} from "./issues.js";
import { checkIntegrity } from "./integrity.js";
import { addReviewsOfDeletedStories } from "./deletion.js";
import { nextSiblingOrder } from "../order.js";
import { IssueError } from "./errors.js";
import { ancestorIsArchived } from "./archived-visibility.js";
import { subtreeIds } from "./subtree.js";
import type { Effort } from "../schemas/effort.js";
import { readEffort } from "./effort-store.js";
import { stampedWorkRoot } from "./work-roots.js";
import { latestOutlineVersionIfAny } from "./effort-outline.js";
import { refuseNewTaskOnLockedStory } from "./append.js";

// What `apply` changed, by id. On an idempotent re-apply all three are empty.
export interface ApplySummary {
  created: string[];
  updated: string[];
  deleted: string[];
}

export interface ApplyOptions {
  // Pruning issues the doc omits is refused unless the caller opts in.
  allowDeletions?: boolean;
}

function describeForDeletion(issue: Issue | undefined, id: string): string {
  if (issue?.kind !== "task") return `${id} (${issue?.kind ?? "issue"})`;
  const commits = issue.commits.length;
  return commits > 0
    ? `${id} (task, ${issue.status}, ${commits} commit${commits === 1 ? "" : "s"})`
    : `${id} (task, ${issue.status})`;
}

// Refuse a prune the caller did not opt into, and refuse pruning finished
// Tasks outright: a done or committed Task leaves the plan only through an
// explicit `issue task delete`.
function refuseUnsafePrune(
  deleteSet: Set<string>,
  onDiskById: Map<string, Issue>,
  options: ApplyOptions,
): void {
  if (deleteSet.size === 0) return;
  const describe = (ids: string[]) =>
    ids.map((id) => describeForDeletion(onDiskById.get(id), id)).join(", ");
  const finished = [...deleteSet].filter((id) => {
    const issue = onDiskById.get(id);
    return issue?.kind === "task" && (issue.status === "done" || issue.commits.length > 0);
  });
  if (finished.length > 0) {
    throw new IssueError(
      "validation",
      `apply would delete finished tasks: ${describe(finished)}; keep them in the doc, or remove each with \`issue task delete <id>\` first`,
    );
  }
  if (options.allowDeletions) return;
  const n = deleteSet.size;
  throw new IssueError(
    "validation",
    `apply would delete ${n} issue${n === 1 ? "" : "s"}: ${describe([...deleteSet])}; to add tasks without deleting use \`issue story append <storyId> <file>\`, or rerun with --allow-deletions`,
  );
}

// Build the on-disk issue for a desired doc node. Doc-owned fields (title,
// partOf, stackedOn) come from the doc. Imperative/progress fields (Story
// `merged`, Task `status`, `needsAttention`, `attentionReason`, `archived`, and
// the STORY_RUNTIME_OPTIONAL_KEYS / TASK_RUNTIME_OPTIONAL_KEYS) and `createdAt` are
// preserved from a same-kind existing issue; for a brand-new issue they are left
// off the draft entirely so `parseIssue` fills them from the schema `.default()`s — except
// `archived`, which is seeded true when any ancestor is archived (matching `create`).
// Story `mergeBase` is derived on read (not stored). `apply` never reads or writes
// runtime state beyond preserving it, and never touches comments.jsonl. `updatedAt` is set
// to `now`; callers revert it when nothing actually changed so re-apply does not churn
// timestamps. A brand-new Story or Task in an Effort covers
// `coversOutlineVersion`, the Effort's latest outline version.
function buildIssue(
  desired: DesiredIssue,
  existing: Issue | undefined,
  now: string,
  preserveStackedOn: boolean,
  onDisk: Issue[],
  coversOutlineVersion: number | undefined,
): Issue {
  const draft: Record<string, unknown> = {
    id: desired.id,
    kind: desired.kind,
    title: desired.title,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  const partOf = desired.partOf;

  // Resolve `stackedOn` up front so both the draft and the sibling-order math
  // key off the same fork point. Normally it is doc-owned (inferred from
  // nesting); a story-rooted doc has no nesting, so `preserveStackedOn` keeps
  // the on-disk fork point — a story doc never moves its fork point.
  let stackedOn: string | undefined;
  if (desired.kind === "story") {
    const prior = existing && existing.kind === "story" ? existing : undefined;
    stackedOn = preserveStackedOn ? prior?.stackedOn : desired.stackedOn;
  }

  // Non-root nodes carry a doc-derived `order` (their array index). Only the
  // doc's root emits `order: undefined`: re-applying an existing root preserves
  // its on-disk order, while a brand-new root appends to its sibling group so it
  // never collides at 0 with an existing sibling.
  if (desired.order !== undefined) {
    draft.order = desired.order;
  } else if (existing?.order !== undefined) {
    draft.order = existing.order;
  } else {
    draft.order = nextSiblingOrder(onDisk, desired.kind, partOf, stackedOn);
  }

  draft.partOf = partOf;
  const prior =
    existing && existing.kind === desired.kind ? existing : undefined;
  if (kindHas(desired.kind, "attention") && prior && hasAttention(prior)) {
    draft.needsAttention = prior.needsAttention;
    draft.attentionReason = prior.attentionReason;
  }
  if (prior) {
    draft.archived = prior.archived;
  } else if (ancestorIsArchived(partOf, onDisk)) {
    draft.archived = true;
  }

  if (desired.kind === "story") {
    const prior = existing && existing.kind === "story" ? existing : undefined;
    if (stackedOn !== undefined) draft.stackedOn = stackedOn;
    if (prior) {
      draft.merged = prior.merged;
      for (const key of STORY_RUNTIME_OPTIONAL_KEYS) {
        if (prior[key] !== undefined) draft[key] = prior[key];
      }
    }
  }

  if (desired.kind === "task") {
    const prior = existing && existing.kind === "task" ? existing : undefined;
    if (prior) {
      draft.status = prior.status;
      for (const key of TASK_RUNTIME_OPTIONAL_KEYS) {
        if (prior[key] !== undefined) draft[key] = prior[key];
      }
    }
  }

  if (
    (desired.kind === "story" || desired.kind === "task") &&
    !existing &&
    coversOutlineVersion !== undefined
  ) {
    draft.coversOutlineVersion = coversOutlineVersion;
  }

  const parsed = parseIssue(draft);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  return parsed.issue;
}

interface ResolvedRoot {
  // The node whose on-disk subtree bounds the reconcile/prune scope.
  rootId: string;
  rootKind: IssueKind;
  desired: DesiredIssue[];
  // Story-rooted docs preserve the on-disk `stackedOn`; see `buildIssue`.
  preserveStackedOn: boolean;
  // Set for an effort-form doc: the Effort already checked against the Project.
  effort?: Effort;
}

function requireProject(id: string, onDiskById: Map<string, Issue>): void {
  const issue = onDiskById.get(id);
  if (!issue) {
    throw new IssueError("validation", `project "${id}" does not exist`);
  }
  if (issue.kind !== "project") {
    throw new IssueError("validation", `"${id}" must be a project, not a ${issue.kind}`);
  }
}

// Resolve which node roots the doc and validate the enclosing parents it names
// by id, refusing a violation before any write. The story form's Story must
// already sit in a work root of the named Project. The effort form's work root
// may be new: only the Effort (and its Project) must already exist.
function resolveRoot(
  doc: ApplyDoc,
  onDiskById: Map<string, Issue>,
): ResolvedRoot {
  requireProject(doc.project, onDiskById);
  return isStoryDoc(doc)
    ? resolveStoryRoot(doc, onDiskById)
    : resolveEffortRoot(doc, onDiskById);
}

function resolveStoryRoot(
  doc: StoryApplyDoc,
  onDiskById: Map<string, Issue>,
): ResolvedRoot {
  const story = onDiskById.get(doc.story.id);
  const root = story?.kind === "story" ? onDiskById.get(story.partOf) : undefined;
  if (!isWorkRootKind(root)) {
    throw new IssueError("validation", storyNotInEffortError(doc.story.id));
  }
  if (root.partOf !== doc.project) {
    throw new IssueError(
      "validation",
      `cannot apply "${doc.story.id}": it already belongs to project "${root.partOf}", not "${doc.project}"`,
    );
  }
  return {
    rootId: doc.story.id,
    rootKind: "story",
    desired: flattenStoryDoc(doc, root.id),
    preserveStackedOn: true,
  };
}

// The Effort is a reference. The work root may be new; when it already exists
// it must be that Effort's root.
function resolveEffortRoot(
  doc: EffortApplyDoc,
  onDiskById: Map<string, Issue>,
): ResolvedRoot {
  let effort: Effort;
  try {
    effort = readEffort(doc.effort);
  } catch (err) {
    if (err instanceof IssueError && err.code === "not_found") {
      throw new IssueError("validation", missingEffortApplyError(doc.effort));
    }
    throw err;
  }
  if (effort.partOf !== doc.project) {
    throw new IssueError(
      "validation",
      `cannot apply "${doc.root.id}": effort "${doc.effort}" belongs to "${effort.partOf}", not "${doc.project}"`,
    );
  }
  const existing = onDiskById.get(doc.root.id);
  if (existing && existing.kind !== "root") {
    throw new IssueError(
      "validation",
      `"${doc.root.id}" must be a root, not a ${existing.kind}`,
    );
  }
  if (existing && existing.effort !== doc.effort) {
    throw new IssueError(
      "validation",
      `cannot apply "${doc.root.id}": it already belongs to effort "${existing.effort}", not "${doc.effort}"`,
    );
  }
  return {
    rootId: doc.root.id,
    rootKind: "root",
    desired: flattenEffortDoc(doc),
    preserveStackedOn: false,
    effort,
  };
}

// The effort form's work root is not part of the flattened desired set. A new
// root is stamped from the Effort and joins the batch; an existing root is
// kept as stored, including the merge base and merge policy from mint time.
function stageWorkRoot(
  doc: EffortApplyDoc,
  effort: Effort,
  issues: Issue[],
  onDiskById: Map<string, Issue>,
  now: string,
  prospective: Map<string, Issue>,
  writes: IssueWrite[],
  created: string[],
): void {
  const existing = onDiskById.get(doc.root.id);
  const root =
    existing?.kind === "root"
      ? existing
      : stampedWorkRoot(effort, doc.root.id, issues, now);
  if (!existing) {
    issues.push(root);
    onDiskById.set(root.id, root);
    writes.push({ issue: root });
    created.push(root.id);
  }
  prospective.set(root.id, root);
}

// Reconcile the declared root's subtree to match `doc`: create new nodes, update
// existing ones (preserving imperative/progress state), and prune on-disk issues
// in that subtree the doc omits (only with `allowDeletions`, and never a
// finished Task — see `refuseUnsafePrune`). The root is a Story or a work root (see
// `resolveRoot`), so the scope is one story's tasks or one work root's stories
// and tasks. The entire prospective set is validated with a single
// `checkIntegrity` pass before any write, so a doc that would leave the graph
// broken is refused with no changes on disk. Runs inside the shared write chain
// and issues-store lock so a second process cannot interleave.
export function apply(doc: ApplyDoc, options: ApplyOptions = {}): Promise<ApplySummary> {
  return serialize(() => {
    // Same one-time migrations as list/create — strip stored mergeBase before
    // unset on new stacked children; archived before create-under-archived.
    ensureMigrations();
    const now = new Date().toISOString();
    const { issues } = readAll();
    const onDiskById = new Map(issues.map((issue) => [issue.id, issue]));
    const { rootId, rootKind, desired, preserveStackedOn, effort } = resolveRoot(
      doc,
      onDiskById,
    );
    // Scope is bounded to the declared root's on-disk subtree; anything else
    // is untouched.
    const scope = subtreeIds(issues, rootId);
    const desiredIds = new Set(desired.map((node) => node.id));

    const created: string[] = [];
    const updated: string[] = [];
    // Full prospective issue set, keyed by id, that must pass integrity as a whole.
    const prospective = new Map<string, Issue>();
    // Writes to commit only after integrity passes.
    const writes: IssueWrite[] = [];
    const coversOutlineVersion = effort ? latestOutlineVersionIfAny(effort.id) : undefined;

    if (!isStoryDoc(doc)) {
      if (!effort) throw new IssueError("validation", missingEffortApplyError(doc.effort));
      // subtreeIds seeds rootId even when the root is not on disk yet. Stage
      // the mint before children so their reconcile sees the parent.
      desiredIds.add(doc.root.id);
      stageWorkRoot(doc, effort, issues, onDiskById, now, prospective, writes, created);
    }

    for (const node of desired) {
      const existing = onDiskById.get(node.id);
      if (existing && !scope.has(node.id)) {
        throw new IssueError(
          "validation",
          `cannot apply "${node.id}": id already exists outside the target ${rootKind} "${rootId}"`,
        );
      }

      const parentStory =
        !existing && node.kind === "task" ? onDiskById.get(node.partOf) : undefined;
      if (parentStory?.kind === "story") refuseNewTaskOnLockedStory(parentStory);

      const next = buildIssue(
        node,
        existing,
        now,
        preserveStackedOn,
        issues,
        coversOutlineVersion,
      );

      if (!existing) {
        prospective.set(next.id, next);
        writes.push({ issue: next, description: node.description ?? `# ${node.title}\n` });
        created.push(next.id);
        continue;
      }

      // Compare with `updatedAt` normalized so an unchanged node keeps its
      // timestamp and is not rewritten. Both objects come from parseIssue, so
      // their key order matches and JSON.stringify is a stable comparison.
      const probe: Issue = { ...next, updatedAt: existing.updatedAt };
      const jsonChanged = JSON.stringify(probe) !== JSON.stringify(existing);
      const descChanged =
        node.description !== undefined &&
        node.description !== readDescription(node.id);
      // A file can be semantically unchanged yet still carry keys the Issue
      // schema does not declare, which parsing drops. Re-apply reconciles the
      // doc against disk, so tidy those off too.
      const staleOnDisk = onDiskHasUnknownKeys(existing);

      if (!jsonChanged && !descChanged && !staleOnDisk) {
        prospective.set(existing.id, existing);
        continue;
      }
      // A stale-key-only rewrite is not a semantic change, so preserve the
      // existing `updatedAt` (the normalized `probe`) rather than churning it.
      const rewritten = !jsonChanged && !descChanged ? probe : next;
      prospective.set(rewritten.id, rewritten);
      writes.push({
        issue: rewritten,
        description: descChanged ? node.description : undefined,
      });
      updated.push(next.id);
    }

    // Prune: on-disk issues in the root's subtree the doc no longer declares.
    // This deliberately does not delegate to `planDeletion`/`remove()`. That
    // planner's job is to *inherit* a deleted branch's fork point onto surviving
    // stacked branches; here every in-scope reference has already been rebuilt
    // from the doc's nesting, so re-inheriting fork points would fight the doc.
    // Docs never declare reviews; a review goes only with its pruned Story.
    const deleteSet = new Set<string>();
    for (const id of scope) {
      if (!desiredIds.has(id) && onDiskById.get(id)?.kind !== "review") deleteSet.add(id);
    }
    addReviewsOfDeletedStories(issues, deleteSet);
    refuseUnsafePrune(deleteSet, onDiskById, options);

    for (const issue of issues) {
      if (deleteSet.has(issue.id) || desiredIds.has(issue.id)) continue;
      prospective.set(issue.id, issue);
    }

    const problems = checkIntegrity([...prospective.values()]);
    if (problems.length > 0) {
      throw new IssueError(
        "validation",
        problems.map((p) => p.message).join("; "),
      );
    }

    commitIssueBatch(writes, [...deleteSet]);

    return { created, updated, deleted: [...deleteSet] };
  });
}
