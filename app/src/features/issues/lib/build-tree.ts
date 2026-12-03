import type { IssueRecord } from "@server/schemas";
import { bySequence } from "@server/order";

export interface IssueNode {
  issue: IssueRecord;
  children: IssueNode[];
}

export function parentOf(issue: IssueRecord): string | undefined {
  return "partOf" in issue ? issue.partOf : undefined;
}

export function issuesById(
  issues: readonly IssueRecord[],
): Map<string, IssueRecord> {
  return new Map(issues.map((issue) => [issue.id, issue]));
}

export type ProjectRecord = Extract<IssueRecord, { kind: "project" }>;

export function listProjects(issues: IssueRecord[]): ProjectRecord[] {
  return issues
    .filter((issue): issue is ProjectRecord => issue.kind === "project")
    .sort(bySequence);
}

/** Walk `partOf` to the containing project id, or the id itself if it is a project. */
export function projectIdOf(
  issueId: string,
  byId: Map<string, IssueRecord>,
): string | null {
  let current = byId.get(issueId);
  while (current) {
    if (current.kind === "project") return current.id;
    const parent = parentOf(current);
    if (!parent) return null;
    current = byId.get(parent);
  }
  return null;
}

/** Walk `partOf` to the containing work root and return its Effort id. */
export function containingEffortId(
  issueId: string,
  byId: Map<string, IssueRecord>,
): string | null {
  let current = byId.get(issueId);
  while (current) {
    if (current.kind === "root") return current.effort;
    const parent = parentOf(current);
    if (!parent) return null;
    current = byId.get(parent);
  }
  return null;
}

export function issueBelongsToProject(
  issueId: string,
  projectId: string,
  byId: Map<string, IssueRecord>,
): boolean {
  return projectIdOf(issueId, byId) === projectId;
}

// Issues belonging to a project: the project node (when present) plus every
// issue whose `partOf` chain reaches it (work roots, their Stories, Tasks, etc.).
export function filterToProject(
  issues: readonly IssueRecord[],
  projectId: string | null,
): IssueRecord[] {
  if (!projectId) return [];
  const childrenOf = new Map<string, IssueRecord[]>();
  for (const issue of issues) {
    const parent = parentOf(issue);
    if (!parent) continue;
    const bucket = childrenOf.get(parent) ?? [];
    bucket.push(issue);
    childrenOf.set(parent, bucket);
  }
  const kept: IssueRecord[] = [];
  const project = issues.find(
    (issue) => issue.id === projectId && issue.kind === "project",
  );
  const queue = project
    ? [project]
    : [...(childrenOf.get(projectId) ?? [])];
  while (queue.length > 0) {
    const issue = queue.shift()!;
    kept.push(issue);
    for (const child of childrenOf.get(issue.id) ?? []) queue.push(child);
  }
  return kept;
}

function storyDeps(story: IssueRecord, siblings: Set<string>): string[] {
  if (story.kind !== "story" || !story.stackedOn) return [];
  return siblings.has(story.stackedOn) ? [story.stackedOn] : [];
}

/** Sibling order for a work root's Stories: `stackedOn` among Stories, else sequence. */
export function orderSiblings(children: IssueRecord[]): IssueRecord[] {
  const sequenced = [...children].sort(bySequence);
  if (!sequenced.every((child) => child.kind === "story")) return sequenced;

  const ids = new Set(sequenced.map((child) => child.id));
  const placed = new Set<string>();
  const ordered: IssueRecord[] = [];
  while (ordered.length < sequenced.length) {
    const next =
      sequenced.find(
        (child) =>
          !placed.has(child.id) &&
          storyDeps(child, ids).every((dep) => placed.has(dep)),
      ) ?? sequenced.find((child) => !placed.has(child.id));
    if (!next) break;
    ordered.push(next);
    placed.add(next.id);
  }
  return ordered;
}

/**
 * Nest parent for the work tree: same-root `stackedOn` Story target wins;
 * otherwise `partOf` (via `parentOf`).
 */
export function nestParentOf(
  issue: IssueRecord,
  byId: Map<string, IssueRecord>,
): string | undefined {
  if (issue.kind === "story" && issue.stackedOn) {
    const base = byId.get(issue.stackedOn);
    if (base?.kind === "story" && base.partOf === issue.partOf) {
      return base.id;
    }
  }
  return parentOf(issue);
}

// Tasks first (the story's own work), then the stories stacked on it.
function orderChildren(children: IssueRecord[]): IssueRecord[] {
  const tasks = children
    .filter((child) => child.kind === "task")
    .sort(bySequence);
  const stories = orderSiblings(
    children.filter((child) => child.kind === "story"),
  );
  return [...tasks, ...stories];
}

/** Nest `issues` under each of `roots` by `nestParentOf`. */
export function buildTree(
  issues: IssueRecord[],
  roots: IssueRecord[],
): IssueNode[] {
  const byId = new Map(issues.map((issue) => [issue.id, issue]));

  const childrenOf = new Map<string, IssueRecord[]>();
  for (const issue of issues) {
    const parent = nestParentOf(issue, byId);
    if (!parent) continue;
    const bucket = childrenOf.get(parent) ?? [];
    bucket.push(issue);
    childrenOf.set(parent, bucket);
  }

  const toNode = (issue: IssueRecord): IssueNode => ({
    issue,
    children: orderChildren(childrenOf.get(issue.id) ?? []).map(toNode),
  });

  return roots.map(toNode);
}

/** The Stories under `node`, each followed by the Stories stacked on it. */
export function storiesInStackOrder(
  node: IssueNode,
): Extract<IssueRecord, { kind: "story" }>[] {
  return node.children.flatMap((child) =>
    child.issue.kind === "story" ? [child.issue, ...storiesInStackOrder(child)] : [],
  );
}

/** Unarchived Stories of one root, in stack order. */
export function storiesOnRoot(
  issues: readonly IssueRecord[],
  rootId: string,
): Extract<IssueRecord, { kind: "story" }>[] {
  const work = issues.filter(
    (issue) => (issue.kind === "story" || issue.kind === "task") && !issue.archived,
  );
  const root = issues.find((issue) => issue.id === rootId);
  const [rootNode] = root ? buildTree(work, [root]) : [];
  return rootNode ? storiesInStackOrder(rootNode) : [];
}
