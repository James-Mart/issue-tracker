import type { Issue } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import type { LegacyIssueOfKind } from "../schemas/legacy-issue.js";
import type { ReviewPrSource } from "../schemas/review-state.js";
import { parsedEffort } from "./efforts.js";
import { lockedPullRequestStory, parsedOfKind } from "./pull-request-effort.js";
import type { RootIssue } from "./work-root-record.js";

export type Idea = LegacyIssueOfKind<"idea">;
export type Outline = LegacyIssueOfKind<"outline">;
export type Epic = LegacyIssueOfKind<"epic">;
export type Story = LegacyIssueOfKind<"story">;
export type Task = LegacyIssueOfKind<"task">;
export type Review = LegacyIssueOfKind<"review">;

/** What an Epic or a project-level root Story holds for its work, and a work root now holds. */
const ROOT_HELD_FIELDS = [
  "mergeBaseOverride",
  "mergePolicy",
  "workQueuedAt",
  "workQueuePosition",
  "workParkedAt",
  "workResumeNote",
  "releasedAt",
] as const;

type RootHeldField = (typeof ROOT_HELD_FIELDS)[number];

function rootHeldFields(source: Epic | Story): Pick<Epic, RootHeldField> {
  return Object.fromEntries(ROOT_HELD_FIELDS.map((key) => [key, source[key]])) as Pick<
    Epic,
    RootHeldField
  >;
}

function definedFields<T extends Record<string, unknown>>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

function ideaSettings(idea: Idea) {
  return {
    labels: idea.labels,
    stakeholder: idea.stakeholder,
    decompositionGate: idea.decompositionGate,
    executionGate: idea.executionGate,
    codeApprovalRequired: idea.codeApprovalRequired,
    outOfBand: idea.outOfBand,
    mergeBase: idea.mergeBase,
    mergePolicy: idea.mergePolicy,
  };
}

/** An Idea with no Outline, as the Effort with its id. */
export function effortFromIdea(idea: Idea): Effort {
  return parsedEffort({
    id: idea.id,
    title: idea.title,
    partOf: idea.partOf,
    archived: idea.archived,
    ...ideaSettings(idea),
    planQueuedAt: idea.planQueuedAt,
  });
}

/**
 * An Outline, and the Idea it came from when there is one, as the Effort with
 * the Outline's id. Conclude copied the Idea's settings onto the Outline and
 * recorded the code-gate verdict there, so a setting the Outline holds is the
 * one its work ran under. `decompositionGate` was never copied and stays the Idea's.
 */
export function effortFromOutline(
  outline: Outline,
  idea: Idea | undefined,
  planQueuedAt: string | undefined,
  placementRoot: (rootId: string) => string,
): Effort {
  const { placementChain } = outline;
  return parsedEffort({
    ...(idea ? ideaSettings(idea) : {}),
    ...definedFields({
      executionGate: outline.executionGate,
      codeApprovalRequired: outline.codeApprovalRequired,
      outOfBand: outline.outOfBand,
      mergeBase: outline.mergeBase,
      mergePolicy: outline.mergePolicy,
    }),
    id: outline.id,
    title: outline.title,
    partOf: outline.partOf,
    archived: outline.archived,
    planQueuedAt,
    concludedAt: outline.concludedAt,
    placementChain: placementChain && {
      ...placementChain,
      root: placementRoot(placementChain.root),
    },
  });
}

/**
 * An Effort minted for work that had no Outline. Its merge defaults are the
 * ones that work was stamped with.
 */
export function effortForWork(
  id: string,
  source: { title: string; partOf: string; archived: boolean; labels?: string[] },
  merge: { mergeBase?: string; mergePolicy?: Effort["mergePolicy"] },
): Effort {
  return parsedEffort({
    id,
    title: source.title,
    partOf: source.partOf,
    archived: source.archived,
    labels: source.labels,
    mergeBase: merge.mergeBase,
    mergePolicy: merge.mergePolicy,
  });
}

/** An Epic as the work root with its id, holding its merge settings and queue slot. */
export function rootFromEpic(epic: Epic, effort: Effort, order: number): RootIssue {
  return parsedOfKind("root", {
    ...rootHeldFields(epic),
    id: epic.id,
    partOf: effort.partOf,
    effort: effort.id,
    title: epic.id,
    needsAttention: epic.needsAttention,
    attentionReason: epic.attentionReason,
    archived: epic.archived,
    order,
    createdAt: epic.createdAt,
    updatedAt: epic.updatedAt,
  });
}

/** A project-level root Story's merge settings and queue slot, as the work root `id`. */
export function rootFromStory(
  story: Story,
  id: string,
  effort: Effort,
  order: number,
): RootIssue {
  return parsedOfKind("root", {
    ...rootHeldFields(story),
    id,
    partOf: effort.partOf,
    effort: effort.id,
    title: id,
    archived: story.archived,
    order,
    createdAt: story.createdAt,
    updatedAt: story.updatedAt,
  });
}

/** The work root of an outside pull request, on the pull request's base. */
export function pullRequestRoot(
  review: Review,
  id: string,
  effort: Effort,
  order: number,
): RootIssue {
  return parsedOfKind("root", {
    id,
    partOf: effort.partOf,
    effort: effort.id,
    title: id,
    mergeBaseOverride: effort.mergeBase,
    archived: review.archived,
    order,
    createdAt: review.createdAt,
    updatedAt: review.updatedAt,
  });
}

/**
 * A Story inside work root `partOf`. The root holds merge settings and the
 * queue slot, so the Story drops its own. `epicVersion` covers a Story the
 * decomposer did not stamp.
 */
export function storyInRoot(
  story: Story,
  partOf: string,
  epicVersion: number | undefined,
  prUrl: string | undefined,
): Extract<Issue, { kind: "story" }> {
  const { sourceIdea: _idea, sourceOutline, ...kept } = story;
  for (const field of ROOT_HELD_FIELDS) delete kept[field];
  return parsedOfKind("story", {
    ...kept,
    partOf,
    coversOutlineVersion: story.coversOutlineVersion ?? sourceOutline?.version ?? epicVersion,
    prUrl: story.prUrl ?? prUrl,
  });
}

export function taskInEffort(task: Task): Extract<Issue, { kind: "task" }> {
  const { sourceIdea: _idea, sourceOutline, ...kept } = task;
  return parsedOfKind("task", {
    ...kept,
    coversOutlineVersion: task.coversOutlineVersion ?? sourceOutline?.version,
  });
}

/**
 * A Review stored under Story `story`. Pull-request facts live on the Story.
 * A recorded checkout stays until the boot worktree pass removes it.
 */
export function reviewUnderStory(review: Review, story: string): Extract<Issue, { kind: "review" }> {
  const { pr: _pr, worktreeSetupFailed: _failed, ...kept } = review;
  return parsedOfKind("review", { ...kept, story });
}

/** The locked Story an outside pull-request review now lives under. */
export function pullRequestStory(
  review: Review,
  pr: ReviewPrSource,
  id: string,
  rootId: string,
): Extract<Issue, { kind: "story" }> {
  return lockedPullRequestStory(pr, {
    id,
    partOf: rootId,
    title: review.title,
    merged: pr.state === "merged",
    archived: review.archived,
    createdAt: review.createdAt,
    updatedAt: review.updatedAt,
  });
}
