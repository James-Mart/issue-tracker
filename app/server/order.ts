import type { Issue, IssueKind } from "./schemas.js";

type Sequenced = Pick<Issue, "order">;

export function bySequence(a: Sequenced, b: Sequenced): number {
  return a.order - b.order;
}

type SequencedWithId = Sequenced & { id: string };

export function bySequenceThenId(a: SequencedWithId, b: SequencedWithId): number {
  return bySequence(a, b) || a.id.localeCompare(b.id);
}

// The sibling group an issue's `order` is unique within: same parent, and for
// Stories also the same fork point, so a work root's base Stories (no
// `stackedOn`) share one bucket and each stack shares another — matching the
// DFS traversal below and the readiness walk in derive.ts. Projects share a
// single global group; a Project's work roots, across its Efforts, share their
// own. This is the one definition of "siblings"; both the integrity
// duplicate-order check and the append math in the writers key off it so they
// can never disagree.
function groupKeyFor(
  kind: IssueKind,
  partOf: string | undefined,
  stackedOn: string | undefined,
): string {
  switch (kind) {
    case "project":
      return "project";
    case "root":
      return `root:${partOf}`;
    case "task":
      return `task:${partOf}`;
    case "review":
      return `review:${partOf}`;
    case "story":
      return `story:${partOf}:${stackedOn ?? ""}`;
  }
}

/** `order` sibling-group key. */
export function siblingGroupKey(issue: Issue): string {
  return groupKeyFor(
    issue.kind,
    "partOf" in issue ? issue.partOf : undefined,
    issue.kind === "story" ? issue.stackedOn : undefined,
  );
}

// The next free `order` for a new node in a sibling group: one past the current
// max (append), or 0 when the group is empty. `excludeId` drops the node itself
// when recomputing on a move. Shared by imperative `create`/reparent and by
// `apply` for a brand-new root node, so a new sibling never collides at 0.
export function nextSiblingOrder(
  issues: Issue[],
  kind: IssueKind,
  partOf: string | undefined,
  stackedOn: string | undefined,
  excludeId?: string,
): number {
  const key = groupKeyFor(kind, partOf, stackedOn);
  let max = -1;
  for (const issue of issues) {
    if (issue.id === excludeId) continue;
    if (siblingGroupKey(issue) !== key) continue;
    if (issue.order > max) max = issue.order;
  }
  return max + 1;
}

type StoryLike = Extract<Issue, { kind: "story" }>;

// Order a work root's Stories for structural traversal (the tree / a stacked
// PR plan), independent of the merged-gated `ready` set. Stories are emitted
// depth-first: base Stories (no `stackedOn`, or a `stackedOn` outside this set)
// first, each immediately followed by the Stories stacked on it, recursively.
// Siblings at every level are ordered by stored `order`. Generic over the
// Story shape so the CLI (with its `IssueRecord` Stories) and a future SDK
// script can share one traversal.
type StackOrderedStory = {
  id: string;
  order: number;
  stackedOn?: string;
};

export function stackedStoryOrder<T extends StackOrderedStory>(
  stories: T[],
): T[] {
  const inSet = new Set(stories.map((s) => s.id));
  const roots: T[] = [];
  const childrenOf = new Map<string, T[]>();
  for (const story of stories) {
    if (story.stackedOn && inSet.has(story.stackedOn)) {
      const bucket = childrenOf.get(story.stackedOn) ?? [];
      bucket.push(story);
      childrenOf.set(story.stackedOn, bucket);
    } else {
      roots.push(story);
    }
  }
  roots.sort(bySequence);
  for (const bucket of childrenOf.values()) bucket.sort(bySequence);

  const ordered: T[] = [];
  const seen = new Set<string>();
  const visit = (story: T): void => {
    if (seen.has(story.id)) return; // defensive: a stackedOn cycle is a problem
    seen.add(story.id);
    ordered.push(story);
    for (const child of childrenOf.get(story.id) ?? []) visit(child);
  };
  for (const root of roots) visit(root);
  return ordered;
}

// The Story at `rootId` plus every Story that transitively `stackedOn`-
// descends from it, ordered by `stackedStoryOrder` (DFS + sibling `order`).
// Collection walks the reverse stackedOn edges; ordering stays one definition.
export function stackedOnSubtree<T extends StoryLike>(
  stories: T[],
  rootId: string,
): T[] {
  const byId = new Map(stories.map((s) => [s.id, s]));
  if (!byId.has(rootId)) return [];

  const childrenOf = new Map<string, T[]>();
  for (const story of stories) {
    if (!story.stackedOn) continue;
    const bucket = childrenOf.get(story.stackedOn) ?? [];
    bucket.push(story);
    childrenOf.set(story.stackedOn, bucket);
  }

  const members: T[] = [];
  const seen = new Set<string>();
  const collect = (id: string): void => {
    if (seen.has(id)) return;
    const story = byId.get(id);
    if (!story) return;
    seen.add(id);
    members.push(story);
    for (const child of childrenOf.get(id) ?? []) collect(child.id);
  };
  collect(rootId);
  return stackedStoryOrder(members);
}
