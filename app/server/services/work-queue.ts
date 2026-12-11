import { existsSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { issuesDir } from "../config.js";
import type { DerivedState, Issue, IssuePatch } from "../schemas.js";
import {
  isWorkRootFinished,
  rootHasRunnableStory,
  workRootPlanIsFinal,
} from "../../src/features/issues/lib/derived.js";
import { derive } from "./derive.js";
import type { IssueWrite } from "./issues.js";
import { mergeIssue } from "./merge.js";
import { forEachOnDiskIssue } from "./scan-disk.js";
import { projectContaining } from "./subtree.js";
import { IssueError, refuseConflict } from "./errors.js";
import { outlineCheckRefusal, type OutlineCheckRefusal } from "./outline-check-hold.js";
import { supersededRefusal } from "./superseded-work-root.js";
import { storiesInWorkRoot } from "./work-root-coverage.js";
import { slotHoldingRootIds, type SlotSnapshot, type WorkRoot } from "./work-slots.js";
import { isWorkRootKind } from "../kind.js";

export function refuseWorkQueueConflict(reason: string, message: string): never {
  refuseConflict(reason, message);
}

const POSITION_BACKFILL_FLAG = ".work-queue-position-backfilled";

function positionFlagPath(): string {
  return join(issuesDir, POSITION_BACKFILL_FLAG);
}

export function workQueuePositionsBackfilled(): boolean {
  return existsSync(positionFlagPath());
}

/** `workQueuedAt` order, then id. Shared by backfill and the launcher tie-break. */
export function compareWorkQueuedAtThenId(a: WorkRoot, b: WorkRoot): number {
  return (
    a.workQueuedAt!.localeCompare(b.workQueuedAt!) || a.id.localeCompare(b.id)
  );
}

/** Clear queue membership and any resume note waiting with it. */
export function queueDeparturePatch(): IssuePatch {
  return {
    workQueuedAt: null,
    workQueuePosition: null,
    workParkedAt: null,
    workResumeNote: null,
  };
}

/**
 * The writes that take `root` out of its Project queue: its queue fields
 * cleared, and `startRequestedAt` dropped on its `not-started` Stories.
 */
export function queueDepartureWrites(
  root: WorkRoot,
  issues: Issue[],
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
    .map((story): Issue => {
      const { startRequestedAt: _cleared, ...rest } = story;
      return { ...rest, updatedAt: now };
    });
  return [clearedRoot, ...clearedStories].map((issue) => ({ issue }));
}

export function nextQueuePosition(
  projectId: string,
  issues: Issue[],
  byId: Map<string, Issue>,
): number {
  let max = 0;
  for (const issue of issues) {
    if (!isWorkRootKind(issue)) continue;
    if (projectContaining(issue, byId) !== projectId) continue;
    if (
      issue.workQueuePosition !== undefined &&
      issue.workQueuePosition > max
    ) {
      max = issue.workQueuePosition;
    }
  }
  return max + 1;
}

export const ENQUEUE_ALREADY_QUEUED = "already-queued";
export const ENQUEUE_HOLDS_SLOT = "holds-slot";
export const ENQUEUE_PLAN_NOT_FINAL = "plan-not-final";
export const ENQUEUE_NO_RUNNABLE_STORY = "no-runnable-story";

type QueueRefusal = { reason: string; message: string } | OutlineCheckRefusal;

/**
 * Why `root` cannot join its Project's queue now: archived, superseded,
 * finished, plan not final, held by an open outline check, already queued or
 * parked, holding a slot, or having no runnable Story. Undefined when it can
 * join.
 */
export function queueRefusal(
  root: WorkRoot,
  issues: Issue[],
  byId: Map<string, Issue>,
  derivedById: Record<string, DerivedState> = derive(issues).byId,
): QueueRefusal | undefined {
  if (root.archived) {
    return { reason: "archived", message: `work root "${root.title}" is archived` };
  }
  const superseded = supersededRefusal(root.id, derivedById);
  if (superseded) return superseded;
  if (isWorkRootFinished(root, issues, derivedById)) {
    return { reason: "finished", message: `work root "${root.title}" is finished` };
  }
  if (!workRootPlanIsFinal(root)) {
    return {
      reason: ENQUEUE_PLAN_NOT_FINAL,
      message: `work root "${root.title}" plan is not final`,
    };
  }
  const outlineCheck = outlineCheckRefusal(root.id, derivedById);
  if (outlineCheck) return outlineCheck;
  if (root.workQueuedAt || root.workParkedAt) {
    return {
      reason: ENQUEUE_ALREADY_QUEUED,
      message: `work root "${root.title}" is already queued`,
    };
  }
  const projectId = projectContaining(root, byId);
  if (!projectId) {
    throw new IssueError("validation", `work root "${root.id}" has no project`);
  }
  const slotHolders = slotHoldingRootIds(projectId, {
    issues,
    derived: derivedById,
    byId,
  });
  if (slotHolders.has(root.id)) {
    return {
      reason: ENQUEUE_HOLDS_SLOT,
      message: `work root "${root.title}" already holds an implementing slot`,
    };
  }
  if (!rootHasRunnableStory(derivedById[root.id])) {
    return {
      reason: ENQUEUE_NO_RUNNABLE_STORY,
      message: `work root "${root.title}" has no runnable story`,
    };
  }
  return undefined;
}

/** Append a root at the back of its Project's queue. */
export function withQueueStamp(
  root: WorkRoot,
  issues: Issue[],
  byId: Map<string, Issue>,
  now: string,
): WorkRoot {
  const projectId = projectContaining(root, byId);
  if (!projectId) {
    throw new Error(`work root "${root.id}" has no project`);
  }
  return {
    ...root,
    workQueuedAt: now,
    workQueuePosition: nextQueuePosition(projectId, issues, byId),
    updatedAt: now,
  };
}

/**
 * True when `root` is neither queued, parked, nor holding an implementing slot.
 * Gates optional enqueue during stacked-Story start so active or already-queued
 * roots take only the Story marker instead of hitting queue conflicts.
 */
export function isWorkRootIdle(
  root: WorkRoot,
  projectId: string,
  snapshot: SlotSnapshot,
): boolean {
  if (root.workQueuedAt || root.workParkedAt) return false;
  return !slotHoldingRootIds(projectId, snapshot).has(root.id);
}

/** Run manual-enqueue checks on `root`, throwing on refusal, and return it stamped. */
export function stampWorkRootForQueue(
  root: WorkRoot,
  issues: Issue[],
  byId: Map<string, Issue>,
  now: string,
  derivedById?: Record<string, DerivedState>,
): WorkRoot {
  const refusal = queueRefusal(root, issues, byId, derivedById);
  if (refusal) {
    const { reason, message, ...details } = refusal;
    refuseConflict(reason, message, details);
  }
  return withQueueStamp(root, issues, byId, now);
}

export interface WorkQueuePositionBackfillResult {
  updated: string[];
  skipped: boolean;
}

/**
 * One-time: roots that already carry `workQueuedAt` and no position get
 * positions in `workQueuedAt` order (id tie-break), per Project, after any
 * position already stored. Later calls no-op once the marker exists.
 */
export function ensureWorkQueuePositionsBackfilled(
  persistIssue: (issue: Issue) => void,
): WorkQueuePositionBackfillResult {
  if (workQueuePositionsBackfilled()) return { updated: [], skipped: true };

  const onDisk = [...forEachOnDiskIssue()];
  const issues = onDisk.map((entry) => entry.issue);
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const missingByProject = new Map<string, WorkRoot[]>();
  for (const { id, issue } of onDisk) {
    if (issue.id !== id) continue;
    if (!isWorkRootKind(issue)) continue;
    if (!issue.workQueuedAt || issue.workQueuePosition !== undefined) continue;
    const projectId = projectContaining(issue, byId);
    if (!projectId) continue;
    const bucket = missingByProject.get(projectId) ?? [];
    bucket.push(issue);
    missingByProject.set(projectId, bucket);
  }

  const updated: string[] = [];
  for (const [projectId, roots] of missingByProject) {
    roots.sort(compareWorkQueuedAtThenId);
    let position = nextQueuePosition(projectId, issues, byId);
    for (const root of roots) {
      persistIssue({ ...root, workQueuePosition: position });
      position += 1;
      updated.push(root.id);
    }
  }

  mkdirSync(issuesDir, { recursive: true });
  writeFileSync(positionFlagPath(), "");
  return { updated, skipped: false };
}
