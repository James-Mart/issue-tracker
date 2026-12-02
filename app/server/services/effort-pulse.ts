import {
  effortChannelDecompose,
  rootIsFinished,
  rootsOfEffort,
  storiesInRoot,
} from "../../src/features/issues/lib/effort-work.js";
import { resolveExecutionGate } from "../../src/features/issues/lib/outline-planning-launch.js";
import { bySequenceThenId } from "../order.js";
import type { ConversationMeta, DerivedState, Issue } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import type { ReviewSubmission } from "../schemas/review-state.js";
import {
  EFFORT_ASK_KINDS,
  type EffortAsk,
  type EffortAskKind,
  type EffortPulse,
} from "../../src/features/issues/lib/effort-asks.js";
import { listConversations } from "./conversations.js";
import { derive } from "./derive.js";
import { latestOutlineVersionIfAny } from "./effort-outline.js";
import { readEffort } from "./effort-store.js";
import { readAll } from "./issues.js";
import { isRunLive } from "./run-live.js";
import { awaitingHumanFromTranscriptFile } from "./transcript-page.js";
import { storyIsOpen } from "./work-root-coverage.js";

type Root = Extract<Issue, { kind: "root" }>;
type Story = Extract<Issue, { kind: "story" }>;
type Task = Extract<Issue, { kind: "task" }>;
type StoryReview = Extract<Issue, { kind: "review" }> & { story: string };

const ASK_TEXT: Record<EffortAskKind, { label: string; action: string }> = {
  planner: { label: "Answer planner question", action: "Answer" },
  gate: { label: "Approve execution gate", action: "Review" },
  work: { label: "Place outline work on the line", action: "Place work" },
  review: { label: "Review awaiting a verdict", action: "Review" },
  attention: { label: "Needs attention", action: "Open" },
};

/** Stories, their Tasks, and their Reviews in tree order. */
export type EffortContents = {
  roots: Root[];
  stories: Story[];
  /** Each Story's Tasks, keyed by Story id. */
  tasksByStory: Map<string, Task[]>;
  reviews: StoryReview[];
};

type PulseInputs = EffortContents & {
  effort: Effort;
  issues: Issue[];
  derived: Record<string, DerivedState>;
  /** Every conversation, newest update first. */
  metas: ConversationMeta[];
};

function isStoryReview(issue: Issue): issue is StoryReview {
  return issue.kind === "review" && issue.story !== undefined;
}

/** Roots, Stories, Tasks, and Reviews contained in one Effort. */
export function effortContents(issues: Issue[], effortId: string): EffortContents {
  const roots = rootsOfEffort(issues, effortId);
  const stories = roots.flatMap((root) =>
    storiesInRoot(issues, root.id).sort(bySequenceThenId),
  );
  const tasksByStory = new Map<string, Task[]>(stories.map((story) => [story.id, []]));
  const reviewByStory = new Map<string, StoryReview>();
  for (const issue of issues) {
    if (issue.kind === "task") tasksByStory.get(issue.partOf)?.push(issue);
    else if (isStoryReview(issue)) reviewByStory.set(issue.story, issue);
  }
  for (const tasks of tasksByStory.values()) tasks.sort(bySequenceThenId);
  return {
    roots,
    stories,
    tasksByStory,
    reviews: stories.flatMap((story) => reviewByStory.get(story.id) ?? []),
  };
}

export function effortAsk(
  kind: EffortAskKind,
  issueId: string,
  label = ASK_TEXT[kind].label,
): EffortAsk {
  return { kind, label, action: ASK_TEXT[kind].action, issueId };
}

function sessionLiveOn(
  metas: readonly ConversationMeta[],
  issueId: string,
  channel: ConversationMeta["channel"],
): boolean {
  return metas.some(
    (meta) => meta.issueId === issueId && meta.channel === channel && isRunLive(meta.id),
  );
}

function plannerAwaitsHuman({ effort, metas }: PulseInputs): boolean {
  const current = metas.find(
    (meta) => meta.issueId === effort.id && meta.channel === "planning" && !meta.archived,
  );
  if (!current || isRunLive(current.id)) return false;
  if (effort.concludedAt !== undefined && current.createdAt <= effort.concludedAt) return false;
  return current.awaitingHuman ?? awaitingHumanFromTranscriptFile(current.id);
}

function gateHoldsWork({ effort, roots, derived, metas }: PulseInputs): boolean {
  if (resolveExecutionGate(effort.executionGate, effort.codeApprovalRequired) === "off") {
    return false;
  }
  const implemented = new Set(
    metas.filter((meta) => meta.channel === "implementing").map((meta) => meta.issueId),
  );
  // Queueing a held root is the human's approval; it then waits for a slot.
  return roots.some(
    (root) =>
      root.releasedAt !== undefined &&
      root.workQueuedAt === undefined &&
      !rootIsFinished(root, derived[root.id]) &&
      !implemented.has(root.id),
  );
}

function workToPlace({ effort, issues, roots, derived, metas }: PulseInputs): boolean {
  if (roots.some((root) => derived[root.id]?.behind === true)) return true;
  const latest = latestOutlineVersionIfAny(effort.id);
  return (
    effortChannelDecompose(effort, latest, roots, issues, derived).ready &&
    !sessionLiveOn(metas, effort.id, "decomposition")
  );
}

/** The outline gate or a standards round is waiting on the human's call. */
function submissionAwaitsVerdict(submission: ReviewSubmission): boolean {
  return (
    submission.outlineCheck?.status === "waiting" || submission.standards?.status === "ready"
  );
}

function reviewAsks({ stories, reviews }: PulseInputs): EffortAsk[] {
  const unmerged = new Set(stories.filter((story) => !story.merged).map((story) => story.id));
  return reviews
    .filter(
      (review) => unmerged.has(review.story) && review.submissions.some(submissionAwaitsVerdict),
    )
    .map((review) => effortAsk("review", review.id));
}

type Flaggable = Pick<Effort, "id" | "needsAttention" | "attentionReason">;

function attentionAskFor(item: Flaggable): EffortAsk[] {
  if (!item.needsAttention) return [];
  return [effortAsk("attention", item.id, item.attentionReason ?? undefined)];
}

/** Flagged items in tree order: the Effort, then each unmerged Story and its open Tasks. */
function attentionAsks({ effort, stories, tasksByStory }: PulseInputs): EffortAsk[] {
  const asks = attentionAskFor(effort);
  for (const story of stories) {
    if (story.merged) continue;
    asks.push(...attentionAskFor(story));
    if (!storyIsOpen(story)) continue;
    for (const task of tasksByStory.get(story.id)!) {
      if (!task.archived) asks.push(...attentionAskFor(task));
    }
  }
  return asks;
}

function effortWideAsk(kind: EffortAskKind, holds: (inputs: PulseInputs) => boolean) {
  return (inputs: PulseInputs) => (holds(inputs) ? [effortAsk(kind, inputs.effort.id)] : []);
}

const ASKS_OF_KIND: Record<EffortAskKind, (inputs: PulseInputs) => EffortAsk[]> = {
  planner: effortWideAsk("planner", plannerAwaitsHuman),
  gate: effortWideAsk("gate", gateHoldsWork),
  work: effortWideAsk("work", workToPlace),
  review: reviewAsks,
  attention: attentionAsks,
};

function runningOn({ effort, roots, stories, tasksByStory, reviews, metas }: PulseInputs): boolean {
  const members = new Set<string>([effort.id]);
  for (const items of [roots, stories, ...tasksByStory.values(), reviews]) {
    for (const item of items) members.add(item.id);
  }
  return metas.some(
    (meta) => meta.issueId !== undefined && members.has(meta.issueId) && isRunLive(meta.id),
  );
}

function pulseFrom(inputs: PulseInputs): EffortPulse {
  const asks = EFFORT_ASK_KINDS.flatMap((kind) => ASKS_OF_KIND[kind](inputs));
  const { roots, derived } = inputs;
  return {
    activity: asks.length > 0 ? "needsYou" : runningOn(inputs) ? "running" : "idle",
    asks,
    merged: roots.length > 0 && roots.every((root) => derived[root.id]?.merged === true),
  };
}

/** One read of issues, derived state, and sessions, shared across a list. */
export type EffortBoard = {
  issues: Issue[];
  derived: Record<string, DerivedState>;
  /** Every conversation, newest update first. */
  metas: ConversationMeta[];
};

export function loadEffortBoard(): EffortBoard {
  const { issues } = readAll();
  return {
    issues,
    derived: derive(issues).byId,
    metas: listConversations(),
  };
}

export function effortPulseOn(
  effort: Effort,
  board: EffortBoard,
  contents: EffortContents = effortContents(board.issues, effort.id),
): EffortPulse {
  return pulseFrom({
    effort,
    issues: board.issues,
    derived: board.derived,
    metas: board.metas,
    ...contents,
  });
}

/** Derived `activity`, `asks`, and `merged` for one Effort. */
export function effortPulse(effortId: string): EffortPulse {
  return effortPulseOn(readEffort(effortId), loadEffortBoard());
}
