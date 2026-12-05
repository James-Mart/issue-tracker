import { leafTasksOf } from "../../src/features/issues/lib/derived.js";
import { progressOfTasks } from "../../src/features/issues/lib/tree-row-indexes.js";
import type { Issue } from "../schemas.js";
import { latestOutlineVersionIfAny } from "./effort-outline.js";

type Story = Extract<Issue, { kind: "story" }>;
type Task = Extract<Issue, { kind: "task" }>;

/** The Effort a Story or Task belongs to, through its work root. */
export function effortOfItem(
  item: Story | Task,
  byId: ReadonlyMap<string, Issue>,
): string | undefined {
  const story = item.kind === "task" ? byId.get(item.partOf) : item;
  if (story?.kind !== "story") return undefined;
  const root = byId.get(story.partOf);
  return root?.kind === "root" ? root.effort : undefined;
}

/** Placement reaches open Stories only: unmerged and not archived. */
export function storyIsOpen(story: Story): boolean {
  return !story.merged && !story.archived;
}

/**
 * A Story is finished when it has Tasks and every one is done, whatever its
 * pull request or review state.
 */
export function storyIsFinished(story: Story, issues: Issue[]): boolean {
  const progress = progressOfTasks(leafTasksOf(story, issues), (task) => task.status);
  return progress !== undefined && progress.done === progress.total;
}

/** An open Story that is not finished, including one partly built or with no Tasks. */
export function storyIsUnfinished(story: Story, issues: Issue[]): boolean {
  return storyIsOpen(story) && !storyIsFinished(story, issues);
}

/**
 * True when the item covers no outline version, or one older than `latest`.
 * Nothing is behind while the Effort has no outline.
 */
export function coversOlderOutline(
  item: { coversOutlineVersion?: number },
  latest: number | undefined,
): boolean {
  if (latest === undefined) return false;
  return item.coversOutlineVersion === undefined || item.coversOutlineVersion < latest;
}

/** A work root is behind when any open Story in it covers an older outline version. */
export function rootIsBehind(
  stories: readonly Story[],
  latest: number | undefined,
): boolean {
  return stories.some((story) => storyIsOpen(story) && coversOlderOutline(story, latest));
}

export function storiesInWorkRoot(issues: readonly Issue[], rootId: string): Story[] {
  return issues.filter(
    (issue): issue is Story => issue.kind === "story" && issue.partOf === rootId,
  );
}

/** Newest outline version any Story in the root covers. Undefined when none is stamped. */
export function rootCoveredVersion(stories: readonly Story[]): number | undefined {
  const stamps = stories
    .map((story) => story.coversOutlineVersion)
    .filter((stamp): stamp is number => stamp !== undefined);
  return stamps.length === 0 ? undefined : Math.max(...stamps);
}

/**
 * Oldest outline version the root's open Stories cover: where the outline
 * diff a placement absorbs starts. Undefined when an open Story covers none.
 */
export function rootOpenCoverageFloor(stories: readonly Story[]): number | undefined {
  const stamps = stories.filter(storyIsOpen).map((story) => story.coversOutlineVersion);
  if (stamps.length === 0 || stamps.includes(undefined)) return undefined;
  return Math.min(...(stamps as number[]));
}

/** The work root's finished unmerged Stories: the change a work root derived from it reshapes. */
export function finishedOpenStories(issues: Issue[], rootId: string): Story[] {
  return storiesInWorkRoot(issues, rootId).filter(
    (story) => storyIsOpen(story) && storyIsFinished(story, issues),
  );
}

/**
 * Outline version the shaped Stories of a derived work root cover, from
 * `reshaped`, its source's `finishedOpenStories`: the oldest any of them
 * covers, so the derived work root is behind exactly when its source was.
 * Undefined when one of them covers none.
 */
export function derivedShapeCoverage(reshaped: readonly Story[]): number | undefined {
  return rootOpenCoverageFloor(reshaped);
}

/** Latest outline version per Effort, each read from disk at most once. */
export function latestOutlineVersionLookup(): (effortId: string) => number | undefined {
  const cache = new Map<string, number | undefined>();
  return (effortId) => {
    if (!cache.has(effortId)) cache.set(effortId, latestOutlineVersionIfAny(effortId));
    return cache.get(effortId);
  };
}
