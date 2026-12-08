import type { Issue } from "./schemas.js";
import { isWorkRootKind } from "./kind.js";

type Story = Extract<Issue, { kind: "story" }>;

export function storyById(issues: Issue[]): Map<string, Story> {
  const map = new Map<string, Story>();
  for (const issue of issues) {
    if (issue.kind === "story") map.set(issue.id, issue);
  }
  return map;
}

/** Build `byId` and `storiesById` indexes in a single pass over `issues`. */
export function indexIssues(issues: Issue[]): {
  byId: Map<string, Issue>;
  storiesById: Map<string, Story>;
} {
  const byId = new Map<string, Issue>();
  const storiesById = new Map<string, Story>();
  for (const issue of issues) {
    byId.set(issue.id, issue);
    if (issue.kind === "story") storiesById.set(issue.id, issue);
  }
  return { byId, storiesById };
}

function issueById(issues: readonly Issue[]): Map<string, Issue> {
  return new Map(issues.map((issue) => [issue.id, issue]));
}

/** Unstacked Story: its work root's override, else trunk. */
function unstackedMergeBase(
  story: Story,
  byId: ReadonlyMap<string, Issue>,
  trunk: string,
): string {
  const root = byId.get(story.partOf);
  return (isWorkRootKind(root) ? root.mergeBaseOverride : undefined) ?? trunk;
}

function resolveMergeBaseInner(
  story: Story,
  byId: ReadonlyMap<string, Issue>,
  storiesById: ReadonlyMap<string, Story> | undefined,
  visiting: Set<string>,
  trunk: string,
): string | undefined {
  if (!story.stackedOn) return unstackedMergeBase(story, byId, trunk);
  if (visiting.has(story.stackedOn)) return undefined;
  const candidate = storiesById
    ? storiesById.get(story.stackedOn)
    : byId.get(story.stackedOn);
  const parent = candidate?.kind === "story" ? candidate : undefined;
  if (!parent) return undefined;
  if (parent.merged) {
    visiting.add(story.stackedOn);
    return resolveMergeBaseInner(parent, byId, storiesById, visiting, trunk);
  }
  return parent.branchName;
}

/**
 * Return a Story's unmerged `stackedOn` ancestors ordered from the bottom of
 * the stack (closest to trunk) upward toward the immediate parent. Stops on a
 * missing parent or cycle. Pure — safe for client bundles.
 */
export function unmergedStackAncestors(
  story: Story,
  storiesById: Map<string, Story>,
): Story[] {
  const seen = new Set<string>([story.id]);
  const topDown: Story[] = [];
  let cursor: Story = story;
  while (cursor.stackedOn) {
    // Dangling stackedOn refs and cycles are reported by derive() integrity
    // checks; stop here rather than looping or failing during derivation.
    if (seen.has(cursor.stackedOn)) break;
    const parent = storiesById.get(cursor.stackedOn);
    if (!parent) break;
    seen.add(parent.id);
    if (!parent.merged) {
      topDown.push(parent);
    }
    cursor = parent;
  }
  topDown.reverse();
  return topDown;
}

/**
 * Derive a Story's `mergeBase` from topology + optional overrides:
 * unstacked → the work root's `mergeBaseOverride` else `trunk`;
 * stacked on a merged parent → `resolve(parent)`; else parent's `branchName`
 * when set; else unset. Pure — safe for client bundles.
 *
 * Optional `storiesById` / `issuesById` avoid rebuilding maps on hot paths
 * (e.g. `derive`); built from `issues` when omitted.
 */
export function resolveMergeBase(
  story: Story,
  issues: readonly Issue[],
  storiesById?: ReadonlyMap<string, Story>,
  trunk = "main",
  issuesById?: ReadonlyMap<string, Issue>,
): string | undefined {
  return resolveMergeBaseInner(
    story,
    issuesById ?? issueById(issues),
    storiesById,
    new Set([story.id]),
    trunk,
  );
}
