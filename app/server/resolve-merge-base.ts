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

function issueById(issues: Issue[]): Map<string, Issue> {
  return new Map(issues.map((issue) => [issue.id, issue]));
}

/** Unstacked Story: its work root's override, else trunk. */
function unstackedMergeBase(
  story: Story,
  byId: Map<string, Issue>,
  trunk: string,
): string {
  const root = byId.get(story.partOf);
  return (isWorkRootKind(root) ? root.mergeBaseOverride : undefined) ?? trunk;
}

function resolveMergeBaseInner(
  story: Story,
  storiesById: Map<string, Story>,
  byId: Map<string, Issue>,
  visiting: Set<string>,
  trunk: string,
): string | undefined {
  if (!story.stackedOn) return unstackedMergeBase(story, byId, trunk);
  if (visiting.has(story.stackedOn)) return undefined;
  const parent = storiesById.get(story.stackedOn);
  if (!parent) return undefined;
  if (parent.merged) {
    visiting.add(story.stackedOn);
    return resolveMergeBaseInner(parent, storiesById, byId, visiting, trunk);
  }
  return parent.branchName;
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
  issues: Issue[],
  storiesById?: Map<string, Story>,
  trunk = "main",
  issuesById?: Map<string, Issue>,
): string | undefined {
  return resolveMergeBaseInner(
    story,
    storiesById ?? storyById(issues),
    issuesById ?? issueById(issues),
    new Set(),
    trunk,
  );
}
