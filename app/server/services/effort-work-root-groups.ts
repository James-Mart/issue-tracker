import type {
  LandedRoot,
  LifecycleArchivedRoot,
  LifecycleSupersededRoot,
} from "../../src/features/issues/lib/effort-lifecycle.js";
import type { DerivedState, Issue } from "../schemas.js";
import {
  derivedRootUnarchiveRefusal,
  type DerivedUnarchiveRefusal,
} from "./source-supersession.js";

type Root = Extract<Issue, { kind: "root" }>;
type Story = Extract<Issue, { kind: "story" }>;
type MergedStory = Story & { mergedAt: string };

export type WorkRootPartitionInput = {
  roots: readonly Root[];
  stories: readonly Story[];
  issues: readonly Issue[];
  derived: Record<string, DerivedState>;
};

export type PartitionedWorkRoots = {
  /** Unarchived, non-superseded roots in stored order (every active + merged root). */
  countedRoots: Root[];
  /** The one active work root: unarchived, unmerged, and not superseded. */
  openRoot?: Root;
  /** The active work root, or the latest merged one when none is active. */
  currentRoot?: Root;
  /** Landing facts for `currentRoot` when it is merged. */
  currentLanded?: LandedRoot;
  /** Unarchived, unmerged work roots superseded by an unarchived derived work root, newest to oldest. */
  superseded: LifecycleSupersededRoot[];
  /** Merged unarchived work roots other than `currentRoot`, newest first. */
  history: Array<{ id: string } & LandedRoot>;
  /** Archived work roots of the Effort, newest first. */
  archivedRoots: Root[];
  /** All issues indexed by id for downstream projections over the same board snapshot. */
  byId: ReadonlyMap<string, Issue>;
};

const indexes = new WeakMap<readonly Issue[], ReadonlyMap<string, Issue>>();

/** `issues` by id, built once per board array however many Efforts it partitions. */
function issueIndex(issues: readonly Issue[]): ReadonlyMap<string, Issue> {
  let index = indexes.get(issues);
  if (!index) {
    index = new Map(issues.map((issue) => [issue.id, issue]));
    indexes.set(issues, index);
  }
  return index;
}

function compareNewestFirst(a: Root, b: Root): number {
  return (
    b.createdAt.localeCompare(a.createdAt) ||
    b.order - a.order ||
    b.id.localeCompare(a.id)
  );
}

/** Single-pass index of each work root's newest unarchived Story with `mergedAt`. */
function latestMergedStoryByRoot(stories: readonly Story[]): Map<string, MergedStory> {
  const byRoot = new Map<string, MergedStory>();
  for (const story of stories) {
    if (story.archived || story.mergedAt === undefined) continue;
    const prior = byRoot.get(story.partOf);
    if (prior === undefined || story.mergedAt > prior.mergedAt) {
      byRoot.set(story.partOf, story as MergedStory);
    }
  }
  return byRoot;
}

function landedForRoot(latestByRoot: ReadonlyMap<string, MergedStory>, root: Root): LandedRoot {
  const latest = latestByRoot.get(root.id);
  // Stories merged before `mergedAt` was recorded leave only the root's own stamp.
  if (!latest) return { mergedAt: root.updatedAt };
  return { mergedAt: latest.mergedAt, ...(latest.prUrl ? { pr: latest.prUrl } : {}) };
}

/** Operator-facing disabled reason for a refused derived work root unarchive. */
export function formatUnarchiveRefusal(refusal: DerivedUnarchiveRefusal): string {
  switch (refusal.reason) {
    case "missing":
    case "not-root":
      return `Source ${refusal.sourceId} is missing`;
    case "archived":
      return `Source ${refusal.sourceId} is archived`;
    case "merged":
      return `Source ${refusal.sourceId} is merged`;
    case "superseded": {
      const holder = refusal.supersededBy ?? refusal.activeWorkRoot;
      return holder
        ? `Source ${refusal.sourceId} already has derived work root ${holder}`
        : `Source ${refusal.sourceId} is superseded`;
    }
    case "coordinator-running":
      return `Source ${refusal.sourceId} has a coordinator run live`;
  }
}

/**
 * Partition every work root of an Effort into its single group and sort each
 * group. Tested in table order, first match wins: Archived, Merged,
 * Superseded, Active.
 */
export function partitionEffortWorkRoots(
  input: WorkRootPartitionInput,
): PartitionedWorkRoots {
  const { roots, stories, issues, derived } = input;
  const latestByRoot = latestMergedStoryByRoot(stories);
  const archivedRoots: Root[] = [];
  const mergedEntries: Array<{ root: Root; landed: LandedRoot }> = [];
  const supersededRoots: Root[] = [];
  const activeRoots: Root[] = [];
  const countedRoots: Root[] = [];

  for (const root of roots) {
    if (root.archived) {
      archivedRoots.push(root);
      continue;
    }
    if (derived[root.id]?.merged === true) {
      mergedEntries.push({ root, landed: landedForRoot(latestByRoot, root) });
      countedRoots.push(root);
      continue;
    }
    if (derived[root.id]?.superseded === true) {
      supersededRoots.push(root);
      continue;
    }
    activeRoots.push(root);
    countedRoots.push(root);
  }

  mergedEntries.sort(
    (a, b) =>
      b.landed.mergedAt.localeCompare(a.landed.mergedAt) ||
      b.root.order - a.root.order ||
      b.root.id.localeCompare(a.root.id),
  );

  const openRoot = activeRoots[0];
  const latestMerged = mergedEntries[0];
  const currentRoot = openRoot ?? latestMerged?.root;
  const currentLanded = openRoot === undefined ? latestMerged?.landed : undefined;

  const history = mergedEntries
    .filter((entry) => entry.root !== currentRoot)
    .map((entry) => ({ id: entry.root.id, ...entry.landed }));

  const byId = issueIndex(issues);
  const chainRank = new Map<string, number>();
  if (openRoot) {
    let cursor: Issue | undefined = openRoot;
    let rank = 0;
    const seen = new Set<string>([openRoot.id]);
    while (cursor?.kind === "root" && cursor.source !== undefined) {
      const next = byId.get(cursor.source);
      // Integrity reports broken or cyclic source links; stop the walk here so
      // remaining superseded roots fall back to newest-first ordering.
      if (!next || seen.has(next.id)) break;
      seen.add(next.id);
      rank += 1;
      chainRank.set(next.id, rank);
      cursor = next;
    }
  }

  supersededRoots.sort((a, b) => {
    const rankA = chainRank.get(a.id);
    const rankB = chainRank.get(b.id);
    if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
    if (rankA !== undefined) return -1;
    if (rankB !== undefined) return 1;
    return compareNewestFirst(a, b);
  });

  archivedRoots.sort(compareNewestFirst);

  return {
    countedRoots,
    openRoot,
    currentRoot,
    currentLanded,
    superseded: supersededRoots.map((root) => ({ id: root.id })),
    history,
    archivedRoots,
    byId,
  };
}

/** Project archived work roots into lifecycle entries with unarchive refusal reasons. */
export function projectArchivedWorkRoots(
  archivedRoots: readonly Root[],
  byId: ReadonlyMap<string, Issue>,
  derived: Record<string, DerivedState>,
  sourceHasLiveCoordinator: (sourceId: string) => boolean,
): LifecycleArchivedRoot[] {
  return archivedRoots.map((root) => {
    const refusal = derivedRootUnarchiveRefusal(
      root,
      byId,
      derived,
      sourceHasLiveCoordinator,
    );
    const unarchiveRefusal = refusal ? formatUnarchiveRefusal(refusal) : undefined;
    return {
      id: root.id,
      ...(root.source !== undefined ? { source: root.source } : {}),
      ...(unarchiveRefusal !== undefined ? { unarchiveRefusal } : {}),
    };
  });
}
