import { rootsOfEffort, storiesInRoot } from "../../src/features/issues/lib/effort-work.js";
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
