import { shapeApprovedFillMessage } from "../../src/features/issues/lib/outline-planning-launch.js";
import { DECOMPOSER_SLOTS, type DecomposerSlot } from "../decomposer-slots.js";
import type { ConversationMeta, Issue } from "../schemas.js";
import type { AgentSessions } from "./agent-sessions.js";
import { conversationExists } from "./conversation-ids.js";
import {
  postConversationMessage,
  type ConversationMessageSessions,
} from "./conversation-message.js";
import { archiveIdleConversation, readConversationMeta } from "./conversations.js";
import { decomposerModels } from "./decomposer-models.js";
import { effortPlacementHost } from "./effort-placement-session.js";
import { errorAfterCommit, IssueError, refuseConflict } from "./errors.js";
import {
  assertGuestAllowsAgentLaunch,
  GUEST_REFUSED_CONVERSATION_MESSAGE,
} from "./guest-agent-launch.js";
import { commitIssueBatch, ensureMigrations, readAll, serialize, update } from "./issues.js";
import {
  clearFillSession,
  clearSlotRecords,
  readFillSession,
  readSlotRecord,
  readySlots,
  writeFillSession,
  type ReadySlot,
} from "./proposal-slot-store.js";
import {
  commitWorkRootRename,
  planWorkRootRename,
  type WorkRootRename,
} from "./rename-work-root.js";
import { busyInAnyProcess } from "./source-supersession.js";
import { storiesInWorkRoot } from "./work-root-coverage.js";
import {
  isUpdateTarget,
  parseProposalFor,
  proposedStoryWrites,
  requireShapeableRoot,
  requireWorkRoot,
} from "./work-root-proposals.js";
import type { RootIssue } from "./work-root-record.js";
import { awaitsModelFamily, modelFamilyOf, withModelFamily } from "./work-roots.js";

/** Approve and Discard cancel decomposer runs and Approve starts the fill turn. */
export type ShapeGateSessions = ConversationMessageSessions & Pick<AgentSessions, "cancel">;

/**
 * The slot an Approve of `root` applies: `slot`, or the one ready slot when
 * none is named. Refused when that slot is not ready (`409` reason
 * `not-ready`), and when no slot is named while two are ready.
 */
function slotToApprove(root: RootIssue, slot: DecomposerSlot | undefined): ReadySlot {
  const ready = readySlots(root);
  if (slot !== undefined) {
    const named = ready.find((candidate) => candidate.slot === slot);
    if (!named) {
      refuseConflict(
        "not-ready",
        `slot "${slot}" of work root "${root.id}" holds no ready proposal`,
      );
    }
    return named;
  }
  if (ready.length === 0) {
    refuseConflict("not-ready", `work root "${root.id}" has no ready proposal`);
  }
  if (ready.length > 1) {
    throw new IssueError(
      "validation",
      `work root "${root.id}" has ${ready.length} ready proposals; name the slot to approve`,
    );
  }
  return ready[0];
}

function openConversation(conversationId: string | undefined): ConversationMeta[] {
  if (conversationId === undefined || !conversationExists(conversationId)) return [];
  const meta = readConversationMeta(conversationId);
  return meta.archived ? [] : [meta];
}

/**
 * The open decomposer conversations `slots` of `root` record. A conversation
 * deleted or archived since has no run to end and nothing to archive.
 */
function slotSessions(root: RootIssue, slots: readonly DecomposerSlot[]): ConversationMeta[] {
  return slots.flatMap((slot) => openConversation(readSlotRecord(root, slot)?.conversationId));
}

/** Cancel each session's run this process holds, and wait until it has settled. */
async function cancelRuns(
  dropped: readonly ConversationMeta[],
  sessions: ShapeGateSessions,
): Promise<void> {
  for (const { id } of dropped) {
    const run = sessions.getActiveRun(id);
    if (!run) continue;
    await sessions.cancel(id);
    await run.wait();
  }
}

/**
 * Archive each dropped session. Refused, before any is archived, while one
 * still has a run: one that is starting, or one another process holds, which
 * this process cannot cancel. Caller holds `serialize()`.
 */
function archiveDroppedSessions(
  dropped: readonly ConversationMeta[],
  sessions: ShapeGateSessions,
): void {
  const busy = busyInAnyProcess(sessions);
  const running = dropped.find((meta) => busy.isBusy(meta.id));
  if (running) {
    refuseConflict(
      "decomposer-running",
      `decomposer conversation "${running.id}" has a live or starting run`,
    );
  }
  for (const meta of dropped) archiveIdleConversation(meta, busy);
}

/** What an Approve of work root `rootId` applies and drops, refused as `approveProposal` says. */
function approvalOf(rootId: string, slot: DecomposerSlot | undefined, issues: Issue[]) {
  const root = requireWorkRoot(issues, rootId);
  requireShapeableRoot(root, issues);
  const approved = slotToApprove(root, slot);
  const dropped = slotSessions(
    root,
    DECOMPOSER_SLOTS.filter((other) => other !== approved.slot),
  );
  return { root, approved, dropped };
}

/**
 * The model that shaped a slot: its decomposer conversation's, or the slot's
 * configured model when a proposal was saved with no decomposer recorded.
 */
function shapingModel({ slot, record }: ReadySlot): string {
  return record.conversationId !== undefined
    ? readConversationMeta(record.conversationId).model
    : decomposerModels()[slot];
}

/**
 * The rename an Approve makes before it applies the proposal: a work root
 * still named `<effortId>-<X>` that holds no Stories takes the family of the
 * model that shaped the approved slot. An Update's work root keeps its id.
 */
function familyRename(
  root: RootIssue,
  approved: ReadySlot,
  issues: Issue[],
  now: string,
): WorkRootRename | undefined {
  if (isUpdateTarget(root)) return undefined;
  if (!awaitsModelFamily(root.effort, root.id)) return undefined;
  if (storiesInWorkRoot(issues, root.id).length > 0) return undefined;
  const id = withModelFamily(root.id, modelFamilyOf(shapingModel(approved)));
  return planWorkRootRename(root, id, issues, now);
}

/**
 * Approve a ready shape proposal of work root `rootId`: `slot`'s, or the one
 * ready slot's when none is named. One write creates the proposal's Stories,
 * with no Tasks, stores `leftOut` on the work root when the proposal carries
 * it, and empties every slot; each other slot's decomposer run is
 * cancelled first and its conversation archived. A work root still named
 * `<effortId>-<X>` that holds no Stories is renamed in that write, before the
 * proposal is applied, to `<effortId>-<X>-<Y>` with the family of the model
 * that shaped the approved slot; an Update's work root is not renamed. The
 * approved slot's decomposer conversation is then sent a fill turn stating
 * the work root's id, one that finishes the update on an Update's work root.
 * Resolves to that id.
 *
 * Refused while the work root is archived (`409` reason `archived`) or
 * superseded (the superseded refusal), when the slot is not ready (`409`
 * reason `not-ready`), when no slot is named while two are ready, when
 * another process holds a run this one would cancel (`409` reason
 * `decomposer-running`), and for a proposal `parseProposalFor` no longer
 * accepts. A guest refuses it when the fill turn would start an agent. A fill
 * turn that does not start leaves the write committed.
 */
export async function approveProposal(
  rootId: string,
  slot: DecomposerSlot | undefined,
  sessions: ShapeGateSessions,
): Promise<string> {
  // A refusal must come before a run is cancelled; the write below repeats it.
  const checked = approvalOf(rootId, slot, readAll().issues);
  if (checked.approved.record.conversationId !== undefined) {
    assertGuestAllowsAgentLaunch(GUEST_REFUSED_CONVERSATION_MESSAGE);
  }
  await cancelRuns(checked.dropped, sessions);

  const applied = await serialize(() => {
    ensureMigrations();
    const { issues } = readAll();
    const { root, approved, dropped } = approvalOf(rootId, slot, issues);
    const now = new Date().toISOString();
    const rename = familyRename(root, approved, issues, now);
    const target = rename?.root ?? root;
    const store = rename?.issues ?? issues;
    const proposal = parseProposalFor(
      { ...approved.record.proposal, root: target.id },
      target,
      store,
    );
    const writes = proposedStoryWrites(target, proposal, store, now);

    archiveDroppedSessions(dropped, sessions);
    if (rename) commitWorkRootRename(rename);
    commitIssueBatch(writes, []);
    clearSlotRecords(target);
    if (approved.record.conversationId !== undefined) {
      writeFillSession(target, approved.record.conversationId);
    }
    return {
      rootId: target.id,
      conversationId: approved.record.conversationId,
      mode: isUpdateTarget(root) ? ("update" as const) : ("decompose" as const),
    };
  });

  if (applied.conversationId !== undefined) {
    try {
      const delivery = await postConversationMessage(
        applied.conversationId,
        shapeApprovedFillMessage(applied.rootId, applied.mode),
        sessions,
      );
      if (delivery.status === "failed") throw new Error(delivery.message);
    } catch (error) {
      throw errorAfterCommit(
        error,
        `work root "${applied.rootId}" approved, but the fill turn did not start`,
      );
    }
  }
  return applied.rootId;
}

/** The work root a Discard of `rootId` empties, and the slot and fill sessions it drops. */
function discardOf(rootId: string, issues: Issue[]) {
  const root = requireWorkRoot(issues, rootId);
  const byId = new Map<string, ConversationMeta>();
  for (const meta of slotSessions(root, DECOMPOSER_SLOTS)) {
    byId.set(meta.id, meta);
  }
  for (const meta of openConversation(readFillSession(root))) {
    byId.set(meta.id, meta);
  }
  return { root, dropped: [...byId.values()] };
}

/**
 * Discard the decomposition waiting on work root `rootId`: every slot is
 * emptied, its decomposer run cancelled and its conversation archived, and a
 * placement chain stored for the work root is cleared. A work root its
 * decomposition created, which holds that record until release, is archived
 * with its Stories and Tasks unless a placement chain was stored for it; any
 * other work root stays as it is. Resolves to whether the work root was
 * archived.
 *
 * Refused when another process holds a run this one would cancel (`409`
 * reason `decomposer-running`).
 */
export async function discardProposals(
  rootId: string,
  sessions: ShapeGateSessions,
): Promise<{ archived: boolean }> {
  await cancelRuns(discardOf(rootId, readAll().issues).dropped, sessions);

  const archived = await serialize(() => {
    const { root, dropped } = discardOf(rootId, readAll().issues);
    archiveDroppedSessions(dropped, sessions);
    clearSlotRecords(root);
    clearFillSession(root);
    const placement = effortPlacementHost(root.effort);
    const placed = placement.readChain()?.root === root.id;
    if (placed) placement.writeChain(undefined);
    return root.createdByDecomposition === true && !root.archived && !placed;
  });
  if (archived) await update(rootId, { archived: true }, { sessions });
  return { archived };
}
