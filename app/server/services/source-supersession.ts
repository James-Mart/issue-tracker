import type { ConversationMeta, DerivedState, Issue } from "../schemas.js";
import { planArchivedCascade, type ArchivedCascadePatch } from "./archived.js";
import {
  archiveIdleConversation,
  channelPredecessors,
  type BusyLookup,
} from "./conversation-meta-index.js";
import { derive } from "./derive.js";
import { IssueError, refuseConflict } from "./errors.js";
import type { IssueWrite } from "./issues.js";
import { isStoryMergeFlip } from "./merge-consequences.js";
import { isRunLive } from "./run-live.js";
import { supersededRefusal } from "./superseded-work-root.js";
import { queueDepartureWrites } from "./work-queue.js";
import type { RootIssue } from "./work-root-record.js";

export interface SourceSupersessionPlan {
  writes: IssueWrite[];
  coordinatorSessions: ConversationMeta[];
  busy: BusyLookup;
}

/**
 * A run counts as busy when this process holds it or another process's
 * run-live marker says it is live: the CLI runs in its own process while
 * the server runs the coordinator and the Effort's outline sessions.
 * When `sessions` is omitted (callers without an in-process agent host),
 * cross-process run-live markers via `isRunLive` are the sole busy signal.
 */
export function busyInAnyProcess(sessions?: BusyLookup): BusyLookup {
  return {
    isBusy: (conversationId) =>
      (sessions?.isBusy(conversationId) ?? false) || isRunLive(conversationId),
  };
}

export type InactiveSourceRefusal = {
  kind: "conflict";
  reason: "archived" | "merged" | "superseded";
  sourceId: string;
  supersededBy?: string;
  activeWorkRoot?: string;
  message: string;
};

/**
 * Why `source` is not currently active (archived, merged, or already
 * superseded), or `undefined` when it is active.
 */
export function inactiveSourceRefusal(
  source: RootIssue,
  derived: Record<string, DerivedState>,
): InactiveSourceRefusal | undefined {
  if (source.archived) {
    return {
      kind: "conflict",
      reason: "archived",
      sourceId: source.id,
      message: `work root "${source.id}" is archived`,
    };
  }
  if (derived[source.id]?.merged) {
    return {
      kind: "conflict",
      reason: "merged",
      sourceId: source.id,
      message: `work root "${source.id}" is merged`,
    };
  }
  const superseded = supersededRefusal(source.id, derived);
  if (superseded) {
    return {
      kind: "conflict",
      reason: "superseded",
      sourceId: source.id,
      supersededBy: derived[source.id]?.supersededBy,
      activeWorkRoot: derived[source.id]?.activeWorkRoot,
      message: superseded.message,
    };
  }
  return undefined;
}

/**
 * Refuse a source work root that is archived, merged, or already superseded by
 * an unarchived derived work root.
 */
export function requireActiveSource(
  source: RootIssue,
  derived: Record<string, DerivedState>,
): void {
  const refusal = inactiveSourceRefusal(source, derived);
  if (refusal) refuseConflict(refusal.reason, refusal.message);
}

/** Whether work root `rootId` currently has a live or starting coordinator run. */
export function sourceCoordinatorIsBusy(rootId: string, busy: BusyLookup): boolean {
  return channelPredecessors(rootId, "implementing").some((meta) => busy.isBusy(meta.id));
}

/**
 * Refuse with `coordinator-running` when work root `rootId` has a live or
 * starting coordinator run; otherwise return its idle coordinator sessions.
 */
export function refuseRunningCoordinator(
  rootId: string,
  busy: BusyLookup,
): ConversationMeta[] {
  if (sourceCoordinatorIsBusy(rootId, busy)) {
    refuseConflict(
      "coordinator-running",
      `work root "${rootId}" has a live or starting coordinator run`,
    );
  }
  return channelPredecessors(rootId, "implementing");
}

/**
 * Refuse when `source` has a live or starting coordinator run, and otherwise
 * return the queue-departure writes and idle coordinator sessions to archive
 * once integrity checks pass.
 */
export function planSourceDeparture(
  source: RootIssue,
  issues: Issue[],
  derived: Record<string, DerivedState>,
  now: string,
  busy: BusyLookup,
): SourceSupersessionPlan {
  const coordinatorSessions = refuseRunningCoordinator(source.id, busy);
  return {
    writes: queueDepartureWrites(source, issues, derived, now),
    coordinatorSessions,
    busy,
  };
}

/** Archive the idle coordinator sessions captured by a supersession plan. */
export function archiveSupersededCoordinators(
  plan: Pick<SourceSupersessionPlan, "coordinatorSessions" | "busy">,
): void {
  for (const meta of plan.coordinatorSessions) {
    archiveIdleConversation(meta, plan.busy);
  }
}

function isDerivedWorkRootUnarchive(before: Issue, after: Issue): before is RootIssue & { source: string } {
  return (
    before.kind === "root" &&
    before.source !== undefined &&
    before.archived &&
    after.kind === "root" &&
    !after.archived
  );
}

export type DerivedUnarchiveRefusal =
  | { kind: "validation"; reason: "missing" | "not-root"; sourceId: string; message: string }
  | InactiveSourceRefusal
  | {
      kind: "conflict";
      reason: "coordinator-running";
      sourceId: string;
      message: string;
    };

/**
 * Why unarchiving `root` (an archived derived work root) would be refused, or
 * `undefined` when unarchive is allowed. Used both to validate the write and
 * to project the disabled reason in the UI.
 */
export function derivedRootUnarchiveRefusal(
  root: RootIssue,
  byId: ReadonlyMap<string, Issue>,
  derived: Record<string, DerivedState>,
  sourceHasLiveCoordinator: (sourceId: string) => boolean,
): DerivedUnarchiveRefusal | undefined {
  if (!root.archived || root.source === undefined) return undefined;
  const source = byId.get(root.source);
  if (!source) {
    return {
      kind: "validation",
      reason: "missing",
      sourceId: root.source,
      message: `source work root "${root.source}" is missing`,
    };
  }
  if (source.kind !== "root") {
    return {
      kind: "validation",
      reason: "not-root",
      sourceId: root.source,
      message: `source "${root.source}" is not a work root`,
    };
  }
  const inactive = inactiveSourceRefusal(source, derived);
  if (inactive) return inactive;
  if (sourceHasLiveCoordinator(source.id)) {
    return {
      kind: "conflict",
      reason: "coordinator-running",
      sourceId: source.id,
      message: `work root "${source.id}" has a live or starting coordinator run`,
    };
  }
  return undefined;
}

/**
 * When `before` -> `after` unarchives a derived work root, validate and plan
 * superseding its source again: the source must exist, be active (unarchived,
 * unmerged, not superseded), and have no live or starting coordinator run.
 * Returns `undefined` for any other transition.
 */
export function planDerivedRootUnarchiveSupersession(
  before: Issue,
  after: Issue,
  issues: Issue[],
  byId: Map<string, Issue>,
  now: string,
  sessions?: BusyLookup,
): SourceSupersessionPlan | undefined {
  if (!isDerivedWorkRootUnarchive(before, after)) return undefined;
  const derived = derive(issues).byId;
  const busy = busyInAnyProcess(sessions);
  const refusal = derivedRootUnarchiveRefusal(before, byId, derived, (sourceId) =>
    sourceCoordinatorIsBusy(sourceId, busy),
  );
  if (refusal) {
    if (refusal.kind === "validation") {
      throw new IssueError("validation", refusal.message);
    }
    refuseConflict(refusal.reason, refusal.message);
  }
  const source = byId.get(before.source);
  if (!source || source.kind !== "root") {
    throw new IssueError("validation", `source work root "${before.source}" is missing`);
  }
  return planSourceDeparture(source, issues, derived, now, busy);
}

/**
 * When `before` -> `after` merges a Story and that merge lands its work root
 * (every Story in it merged), plan archiving every superseded work root along
 * the landed work root's `source` chain, each with its Stories and Tasks. The
 * landed work root's own derived work root is left alone. Empty for any other
 * transition.
 */
export function planLandedSourceChainArchive(
  before: Issue,
  after: Issue,
  byId: ReadonlyMap<string, Issue>,
): ArchivedCascadePatch[] {
  if (!isStoryMergeFlip(before, after)) return [];
  const prospectiveById = new Map(byId).set(after.id, after);
  const prospective = [...prospectiveById.values()];
  const derived = derive(prospective).byId;
  if (!derived[after.partOf]?.merged) return [];

  const sourceRootOf = (issue: Issue): Issue | undefined =>
    issue.kind === "root" && issue.source !== undefined
      ? prospectiveById.get(issue.source)
      : undefined;
  const patches: ArchivedCascadePatch[] = [];
  // Integrity reports a source cycle; the walk stops before it revisits a
  // work root.
  const seen = new Set([after.partOf]);
  for (
    let root = sourceRootOf(prospectiveById.get(after.partOf)!);
    root !== undefined && !seen.has(root.id);
    root = sourceRootOf(root)
  ) {
    seen.add(root.id);
    if (!derived[root.id]?.superseded) continue;
    patches.push(
      { id: root.id, archived: true },
      ...planArchivedCascade(root, { archived: true }, prospective),
    );
  }
  return patches;
}
