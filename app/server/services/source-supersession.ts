import type { ConversationMeta, DerivedState, Issue } from "../schemas.js";
import { planArchivedCascade, type ArchivedCascadePatch } from "./archived.js";
import {
  archiveIdleConversation,
  channelPredecessors,
  type BusyLookup,
} from "./conversations.js";
import { derive } from "./derive.js";
import { IssueError, refuseConflict } from "./errors.js";
import type { IssueWrite } from "./issues.js";
import { isStoryMergeFlip } from "./merge-consequences.js";
import { isRunLive } from "./run-live.js";
import { refuseSupersededWorkRoot } from "./superseded-work-root.js";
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

/**
 * Refuse a source work root that is archived, merged, or already superseded by
 * an unarchived derived work root.
 */
export function requireActiveSource(
  source: RootIssue,
  derived: Record<string, DerivedState>,
): void {
  if (source.archived) {
    refuseConflict("archived", `work root "${source.id}" is archived`);
  }
  if (derived[source.id]?.merged) {
    refuseConflict("merged", `work root "${source.id}" is merged`);
  }
  refuseSupersededWorkRoot(source.id, derived);
}

/**
 * Refuse with `coordinator-running` when work root `rootId` has a live or
 * starting coordinator run; otherwise return its idle coordinator sessions.
 */
export function refuseRunningCoordinator(
  rootId: string,
  busy: BusyLookup,
): ConversationMeta[] {
  const coordinatorSessions = channelPredecessors(rootId, "implementing");
  if (coordinatorSessions.some((meta) => busy.isBusy(meta.id))) {
    refuseConflict(
      "coordinator-running",
      `work root "${rootId}" has a live or starting coordinator run`,
    );
  }
  return coordinatorSessions;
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
  const source = byId.get(before.source);
  if (!source) {
    throw new IssueError(
      "validation",
      `source work root "${before.source}" is missing`,
    );
  }
  if (source.kind !== "root") {
    throw new IssueError(
      "validation",
      `source "${before.source}" is not a work root`,
    );
  }
  const derived = derive(issues).byId;
  requireActiveSource(source, derived);
  return planSourceDeparture(source, issues, derived, now, busyInAnyProcess(sessions));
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
