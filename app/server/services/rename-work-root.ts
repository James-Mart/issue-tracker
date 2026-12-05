import { renameSync } from "fs";
import { dirname, join } from "path";
import { parseIssue, type Issue } from "../schemas.js";
import { repointConversationAnchors } from "./conversation-meta-index.js";
import { idsOccupyingStore, readEffort, writeEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { issueDir } from "./issues-file.js";
import { assertWritesKeepIntegrity, commitIssueBatch, type IssueWrite } from "./issues.js";
import type { RootIssue } from "./work-root-record.js";

/** A validated rename of a work root that nothing has written yet. */
export interface WorkRootRename {
  from: RootIssue;
  /** The work root under its new id. */
  root: RootIssue;
  /** The work root and every work root that named it, as the rename stores them. */
  writes: IssueWrite[];
  /** The store's issues once the rename is committed. */
  issues: Issue[];
}

/**
 * Plan renaming work root `root` to `newId`. Refused when `newId` is not a
 * kebab-case id or is already in the store.
 *
 * This is the one id change in the store, made by the Approve that applies a
 * work root's first Stories. Stories are not repointed: the work root holds
 * none.
 */
export function planWorkRootRename(
  root: RootIssue,
  newId: string,
  issues: Issue[],
  now: string,
): WorkRootRename {
  if (idsOccupyingStore(issues.map((issue) => issue.id)).has(newId)) {
    throw new IssueError("validation", `issue id "${newId}" is already in the store`);
  }
  const parsed = parseIssue({ ...root, id: newId, title: newId, updatedAt: now });
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  const renamed = parsed.issue as RootIssue;

  const repointed = new Map<string, Issue>();
  for (const issue of issues) {
    if (issue.kind === "root" && issue.source === root.id) {
      repointed.set(issue.id, { ...issue, source: newId });
    }
  }
  const after = [
    ...issues
      .filter((issue) => issue.id !== root.id)
      .map((issue) => repointed.get(issue.id) ?? issue),
    renamed,
  ];
  const writes = [renamed, ...repointed.values()].map((issue) => ({ issue }));
  assertWritesKeepIntegrity(writes, after);
  return { from: root, root: renamed, writes, issues: after };
}

/**
 * Write a planned rename. The work root's directory moves to the new id with
 * everything it holds, and what stored the old id names the new one: a work
 * root's `source`, the Effort's placement chain, and the conversations
 * anchored on the work root. The old id resolves to nothing afterwards.
 * Caller holds `serialize()`.
 */
export function commitWorkRootRename(rename: WorkRootRename): void {
  const { from, root } = rename;
  const directory = issueDir(from.id);
  renameSync(directory, join(dirname(directory), root.id));
  commitIssueBatch(rename.writes, []);
  const effort = readEffort(root.effort);
  if (effort.placementChain?.root === from.id) {
    writeEffort({ ...effort, placementChain: { ...effort.placementChain, root: root.id } });
  }
  repointConversationAnchors(from.id, root.id);
}
