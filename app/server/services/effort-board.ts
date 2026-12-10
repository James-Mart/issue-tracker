import { bySequenceThenId } from "../order.js";
import type { ConversationMeta, DerivedState, Issue } from "../schemas.js";
import { listSortedConversationMetas } from "./conversation-meta-index.js";
import { derive } from "./derive.js";
import { readAll } from "./issues.js";

type Root = Extract<Issue, { kind: "root" }>;
type Story = Extract<Issue, { kind: "story" }>;
type Task = Extract<Issue, { kind: "task" }>;
type StoryReview = Extract<Issue, { kind: "review" }> & { story: string };

/** Stories, their Tasks, and their Reviews in tree order. */
export type EffortContents = {
  roots: Root[];
  stories: Story[];
  /** Each Story's Tasks, keyed by Story id. */
  tasksByStory: Map<string, Task[]>;
  reviews: StoryReview[];
};

function isStoryReview(issue: Issue): issue is StoryReview {
  return issue.kind === "review" && issue.story !== undefined;
}

/** Roots, Stories, Tasks, and Reviews contained in one Effort. */
export function effortContents(issues: Issue[], effortId: string): EffortContents {
  const index = containmentIndex(issues);
  const roots = [...(index.rootsByEffort.get(effortId) ?? [])];
  const stories = roots.flatMap((root) => index.storiesByRoot.get(root.id) ?? []);
  const tasksByStory = new Map<string, Task[]>(
    stories.map((story) => [story.id, [...(index.tasksByStory.get(story.id) ?? [])]]),
  );
  return {
    roots,
    stories,
    tasksByStory,
    reviews: stories.flatMap((story) => index.reviewByStory.get(story.id) ?? []),
  };
}

type ContainmentIndex = {
  rootsByEffort: Map<string, Root[]>;
  storiesByRoot: Map<string, Story[]>;
  tasksByStory: Map<string, Task[]>;
  reviewByStory: Map<string, StoryReview>;
};

const containmentIndexes = new WeakMap<readonly Issue[], ContainmentIndex>();

/** Parent-to-children groups of `issues` in tree order, built once per board array. */
function containmentIndex(issues: readonly Issue[]): ContainmentIndex {
  const cached = containmentIndexes.get(issues);
  if (cached) return cached;
  const index: ContainmentIndex = {
    rootsByEffort: new Map(),
    storiesByRoot: new Map(),
    tasksByStory: new Map(),
    reviewByStory: new Map(),
  };
  const push = <T>(groups: Map<string, T[]>, key: string, item: T) => {
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  };
  for (const issue of issues) {
    if (issue.kind === "root") push(index.rootsByEffort, issue.effort, issue);
    else if (issue.kind === "story") push(index.storiesByRoot, issue.partOf, issue);
    else if (issue.kind === "task") push(index.tasksByStory, issue.partOf, issue);
    else if (isStoryReview(issue)) index.reviewByStory.set(issue.story, issue);
  }
  for (const roots of index.rootsByEffort.values()) {
    roots.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  }
  for (const stories of index.storiesByRoot.values()) stories.sort(bySequenceThenId);
  for (const tasks of index.tasksByStory.values()) tasks.sort(bySequenceThenId);
  containmentIndexes.set(issues, index);
  return index;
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
    metas: listSortedConversationMetas(),
  };
}
