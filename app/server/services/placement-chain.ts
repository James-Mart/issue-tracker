import { DECOMPOSITION_SLOT } from "../decomposer-slots.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { readConversationMeta, startFirstPrompt } from "./conversations.js";
import { effortPlacementHost } from "./effort-placement-session.js";
import { requireEffortDirectory } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { appendComment, readAll, serialize } from "./issues.js";
import { requireNoPlacement, type PlacementHost } from "./placement-host.js";
import { clearSlotRecords, readySlots } from "./proposal-slot-store.js";
import { releaseWorkRoot } from "./release-work-root.js";
import { assignShapingSessionBeforeStart, requireWorkRoot } from "./work-root-proposals.js";
import type { ConversationMeta } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import type { PlacementChain, PlacementStep } from "../schemas/placement-chain.js";
import type { TaskingRunOutcome } from "./review-tasking.js";

const NEXT_STEP = {
  decomposer: "reconciler",
  reconciler: "polish",
  polish: "release",
} as const satisfies Record<PlacementStep, PlacementStep | "release">;

/** `stored` is `expected` at the same step, run by the same session. */
function sameStep(stored: PlacementChain | undefined, expected: PlacementChain): boolean {
  if (!stored) return false;
  return (
    stored.root === expected.root &&
    stored.action === expected.action &&
    stored.from === expected.from &&
    stored.version === expected.version &&
    stored.shapeGate === expected.shapeGate &&
    stored.step === expected.step &&
    stored.conversationId === expected.conversationId
  );
}

/**
 * Drop `expected` when the host's chain is still at that step, so a failed
 * start never clears a step another start has since recorded. Caller holds
 * `serialize()`.
 */
function clearMatchingChain(host: PlacementHost, expected: PlacementChain): void {
  if (!sameStep(host.readChain(), expected)) return;
  host.writeChain(undefined);
}

async function clearMatchingChainLater(
  host: PlacementHost,
  expected: PlacementChain,
): Promise<void> {
  await serialize(() => {
    clearMatchingChain(host, expected);
  });
}

/**
 * Open the session for `chain`'s waiting step, record it on the stored chain,
 * then start its first turn. The session is recorded before its run starts so
 * the run's end finds its step however soon it comes. Update's decomposer is
 * also recorded as its root's `DECOMPOSITION_SLOT` decomposer, so Approve
 * sends it the fill turn.
 */
async function startChainStep(
  host: PlacementHost,
  chain: PlacementChain,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  const { meta, firstPrompt } = await host.createStepSession(chain, sessions);
  const running = { ...chain, conversationId: meta.id };
  let recorded = false;
  try {
    recorded = await serialize(() => {
      if (!sameStep(host.readChain(), chain)) return false;
      host.writeChain(running);
      return true;
    });
  } finally {
    if (!recorded) firstPrompt.claim.release();
  }
  if (!recorded) {
    throw new Error(
      `placement chain on effort ${host.id} changed before its ${chain.step} session started`,
    );
  }
  try {
    if (chain.step === "decomposer") {
      await assignShapingSessionBeforeStart(chain.root, DECOMPOSITION_SLOT, meta.id, firstPrompt);
    }
    const started = await startFirstPrompt(meta.id, firstPrompt, sessions);
    if (!started.ok) throw new Error(started.message);
  } catch (error) {
    await clearMatchingChainLater(host, running);
    throw error;
  }
  return meta;
}

/**
 * Store the chain `prepare` returns on the host, then open its first step's
 * session. `prepare` runs in the same store write and refuses a root the
 * action does not apply to. A stored chain or a busy channel is `409`. The
 * chain is cleared when the session does not start.
 */
export async function startPlacementChain(
  host: PlacementHost,
  prepare: () => PlacementChain,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  const chain = await serialize(() => {
    requireNoPlacement(host.id, host.readChain());
    const next = prepare();
    host.writeChain(next);
    return next;
  });
  try {
    return await startChainStep(host, chain, sessions);
  } catch (error) {
    await clearMatchingChainLater(host, chain);
    throw error;
  }
}

/** The chain this conversation runs the current step of, or undefined. */
function chainStepRunBy(
  meta: ConversationMeta,
): { host: PlacementHost; chain: PlacementChain } | undefined {
  const role = meta.outlineRole;
  if (role !== "decomposer" && role !== "reconciler" && role !== "polish") {
    return undefined;
  }
  if (meta.issueId === undefined) return undefined;
  requireEffortDirectory(meta.issueId);
  const host = effortPlacementHost(meta.issueId);
  const chain = host.readChain();
  if (!chain || chain.conversationId !== meta.id) return undefined;
  return { host, chain };
}

/** A restart cut this conversation's run off; clear the chain it was the current step of. */
export async function clearChainCutOffIn(meta: ConversationMeta): Promise<void> {
  const step = chainStepRunBy(meta);
  if (step) await clearMatchingChainLater(step.host, step.chain);
}

/**
 * Advance the host's placement chain when its current step's run ends.
 * `finished` leaves the next step waiting for the launcher, which starts it
 * once this run has settled and its session no longer holds the channel, or
 * releases the root after polish; Update's decomposer step stays current
 * while its proposal waits for Approve. Any other ending clears the chain and
 * leaves the root's stamp as it is. Returns false when this run is not the
 * chain's current step.
 */
export async function classifyPlacementRun(
  conversationId: string,
  outcome: TaskingRunOutcome,
): Promise<boolean> {
  let meta: ConversationMeta;
  try {
    meta = readConversationMeta(conversationId);
  } catch (error) {
    if (error instanceof IssueError && error.code === "not_found") return false;
    throw error;
  }
  const step = chainStepRunBy(meta);
  if (!step) return false;
  const { host, chain } = step;

  if (outcome.status !== "finished") {
    await clearMatchingChainLater(host, chain);
    return true;
  }

  const next = NEXT_STEP[chain.step];
  if (next === "release") {
    try {
      await releaseWorkRoot(chain.root, { again: true });
    } catch (error) {
      // Placement must not stay live when release fails: the row can start
      // again, and the root's stamp is left as it is.
      console.error(
        `placement release failed for root ${chain.root} on effort ${host.id}`,
        error,
      );
    }
    await clearMatchingChainLater(host, chain);
    return true;
  }

  const { conversationId: _finished, ...placement } = chain;
  await serialize(() => {
    if (!sameStep(host.readChain(), chain)) return;
    if (chain.step === "decomposer") {
      const root = requireWorkRoot(readAll().issues, chain.root);
      // Approve's fill turn runs in this same session and ends the step.
      if (readySlots(root).length > 0) return;
      // An Update that adds no Story leaves its slot with no proposal.
      clearSlotRecords(root);
    }
    host.writeChain({ ...placement, step: next });
  });
  return true;
}

/** A stored chain whose current step no session runs yet. */
export type WaitingPlacement = { host: PlacementHost; chain: PlacementChain };

export function waitingPlacements(efforts: readonly Effort[]): WaitingPlacement[] {
  return efforts.flatMap((effort) => {
    const chain = effort.placementChain;
    if (!chain || chain.conversationId !== undefined) return [];
    return [{ host: effortPlacementHost(effort.id), chain }];
  });
}

/**
 * Start each waiting step. One refused because its channel is still busy
 * stays waiting for a later pass; any other failure ends the chain and notes
 * it on the Effort.
 */
export async function drainPlacementSteps(
  placements: readonly WaitingPlacement[],
  sessions: ConversationMessageSessions,
): Promise<void> {
  for (const { host, chain } of placements) {
    try {
      await startChainStep(host, chain, sessions);
    } catch (error) {
      if (error instanceof IssueError && error.code === "conflict") continue;
      const message = error instanceof Error ? error.message : String(error);
      await clearMatchingChainLater(host, chain);
      await appendComment(host.id, {
        role: "launcher",
        body: `Placement ${chain.step} failed to start: ${message}`,
      });
    }
  }
}
