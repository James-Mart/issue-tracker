import type { DerivedState, Issue, IssueDetail } from "../schemas.js";
import { isWorkRootKind } from "../kind.js";
import { derive } from "./derive.js";
import { IssueError } from "./errors.js";
import { problemsForIds } from "./integrity.js";
import {
  commitIssueBatch,
  ensureMigrations,
  read,
  readAll,
  readIssueOrThrow,
  serialize,
  type IssueWrite,
} from "./issues.js";
import { mergeIssue } from "./merge.js";
import { projectContaining } from "./subtree.js";
import { queueDeparturePatch, refuseWorkQueueConflict } from "./work-queue.js";
import { storiesInWorkRoot } from "./work-root-coverage.js";
import {
  slotHoldingRootIds,
  type WorkRoot,
} from "./work-slots.js";

type Story = Extract<Issue, { kind: "story" }>;

export const DEQUEUE_NOT_QUEUED = "not-queued";
export const DEQUEUE_HOLDS_SLOT = "holds-slot";

function clearStartRequestedAt(story: Story, now: string): Story {
  const { startRequestedAt: _cleared, ...rest } = story;
  return { ...rest, updatedAt: now };
}

function planDequeueWrites(
  root: WorkRoot,
  issues: Issue[],
  byId: ReadonlyMap<string, Issue>,
  derivedById: Record<string, DerivedState>,
  now: string,
): IssueWrite[] {
  const clearedRoot: Issue = {
    ...mergeIssue(root, queueDeparturePatch()),
    updatedAt: now,
  };
  const clearedStories = storiesInWorkRoot(issues, root.id)
    .filter(
      (story) =>
        story.startRequestedAt !== undefined &&
        derivedById[story.id].storyStatus === "not-started",
    )
    .map((story) => clearStartRequestedAt(story, now));

  const writes: IssueWrite[] = [
    { issue: clearedRoot },
    ...clearedStories.map((issue) => ({ issue })),
  ];
  const prospective = new Map(byId);
  for (const { issue } of writes) {
    prospective.set(issue.id, issue);
  }
  const writtenIds = new Set(writes.map(({ issue }) => issue.id));
  const problems = problemsForIds(writtenIds, [...prospective.values()]);
  if (problems.length > 0) {
    throw new IssueError(
      "validation",
      problems.map((problem) => problem.message).join("; "),
    );
  }
  return writes;
}

/**
 * Remove a waiting or parked work root from its Project queue and drop
 * `startRequestedAt` on its `not-started` Stories in the same write. Running
 * and paused roots (slot holders) are refused.
 */
export async function dequeueWorkRoot(id: string): Promise<IssueDetail> {
  await serialize(() => {
    ensureMigrations();
    readIssueOrThrow(id);
    const { issues } = readAll();
    const byId = new Map(issues.map((issue) => [issue.id, issue]));
    const current = byId.get(id);
    const root = isWorkRootKind(current) ? current : undefined;
    if (!root) {
      throw new IssueError(
        "validation",
        `issue "${id}" is not an implementing work root`,
      );
    }
    if (!root.workQueuedAt && !root.workParkedAt) {
      refuseWorkQueueConflict(
        DEQUEUE_NOT_QUEUED,
        `work root "${root.title}" is not queued`,
      );
    }
    const projectId = projectContaining(root, byId);
    if (!projectId) {
      throw new IssueError("validation", `work root "${root.id}" has no project`);
    }
    const derived = derive(issues);
    const slotHolders = slotHoldingRootIds(projectId, {
      issues,
      derived: derived.byId,
      byId,
    });
    if (slotHolders.has(root.id)) {
      refuseWorkQueueConflict(
        DEQUEUE_HOLDS_SLOT,
        `work root "${root.title}" holds an implementing slot`,
      );
    }
    const writes = planDequeueWrites(
      root,
      issues,
      byId,
      derived.byId,
      new Date().toISOString(),
    );
    commitIssueBatch(writes, []);
  });
  return read(id);
}
