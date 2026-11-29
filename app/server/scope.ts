import type { IssueRecord } from "./schemas.js";
import { isEffortDirectory } from "./services/effort-store.js";
import { subtreeIds } from "./services/subtree.js";

type StoryRecord = Extract<IssueRecord, { kind: "story" }>;
type RootRecord = Extract<IssueRecord, { kind: "root" }>;

// Shared `tree` / `list` scope: optional positional id after kind checks.
// Story scope carries the record so tree render does not re-look it up.
export type BoardScope =
  | { kind: "all" }
  | { kind: "project"; projectId: string }
  | { kind: "effort"; effortId: string }
  | { kind: "root"; rootId: string }
  | { kind: "story"; story: StoryRecord };

/** An Effort's work roots, in order. */
export function effortRoots<T extends IssueRecord>(
  issues: T[],
  effortId: string,
): Extract<T, RootRecord>[] {
  return issues
    .filter(
      (issue): issue is Extract<T, RootRecord> =>
        issue.kind === "root" && issue.effort === effortId,
    )
    .sort((a, b) => a.order - b.order);
}

export function resolveBoardScope(
  id: string | undefined,
  issues: IssueRecord[],
  verb: "tree" | "list",
): BoardScope {
  if (!id) return { kind: "all" };
  if (isEffortDirectory(id)) return { kind: "effort", effortId: id };
  const issue = issues.find((candidate) => candidate.id === id);
  if (!issue) throw new Error(`unknown issue "${id}"`);
  switch (issue.kind) {
    case "project":
      return { kind: "project", projectId: issue.id };
    case "root":
      return { kind: "root", rootId: issue.id };
    case "story":
      return { kind: "story", story: issue };
    case "task":
      throw new Error(
        `cannot scope ${verb} to a task; pass story "${issue.partOf}" or its work root instead`,
      );
    case "review":
      throw new Error(
        `cannot scope ${verb} to a review; pass project "${issue.partOf}" instead`,
      );
  }
}

export function scopeIssueIds(scope: BoardScope, issues: IssueRecord[]): Set<string> {
  switch (scope.kind) {
    case "all":
      return new Set(issues.map((issue) => issue.id));
    case "project":
      return subtreeIds(issues, scope.projectId);
    case "effort": {
      const ids = new Set<string>();
      for (const root of effortRoots(issues, scope.effortId)) {
        for (const id of subtreeIds(issues, root.id)) ids.add(id);
      }
      return ids;
    }
    case "root":
      return subtreeIds(issues, scope.rootId);
    case "story":
      return subtreeIds(issues, scope.story.id);
  }
}

export function assertScopeVisible(scope: BoardScope, visibleIds: Set<string>): void {
  if (scope.kind === "root" && !visibleIds.has(scope.rootId)) {
    throw new Error(`work root "${scope.rootId}" is archived; pass --show-archived`);
  }
  if (scope.kind === "story" && !visibleIds.has(scope.story.id)) {
    throw new Error(
      `story "${scope.story.id}" is archived; pass --show-archived`,
    );
  }
}
