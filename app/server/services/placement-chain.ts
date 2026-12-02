import type { ConversationMessageSessions } from "./conversation-message.js";
import { readConversationMeta } from "./conversations.js";
import { effortPlacementHost } from "./effort-placement-session.js";
import { requireEffortDirectory } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { serialize } from "./issues.js";
import { requireNoPlacement, type PlacementHost } from "./placement-host.js";
import { releaseWorkRoot } from "./release-work-root.js";
import type { ConversationMeta } from "../schemas.js";
import type { PlacementChain, PlacementStep } from "../schemas/placement-chain.js";
import type { TaskingRunOutcome } from "./review-tasking.js";

const NEXT_STEP = {
  decomposer: "reconciler",
  reconciler: "polish",
  polish: "release",
} as const satisfies Record<PlacementStep, PlacementStep | "release">;

function samePlacement(
  stored: PlacementChain | undefined,
  expected: PlacementChain,
): boolean {
  if (!stored) return false;
  return (
    stored.root === expected.root &&
    stored.action === expected.action &&
    stored.from === expected.from &&
    stored.version === expected.version
  );
}

/** Drop `expected` when it is still the host's chain. Caller holds `serialize()`. */
function clearMatchingChain(host: PlacementHost, expected: PlacementChain): void {
  if (!samePlacement(host.readChain(), expected)) return;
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
    return await host.startStep(chain, sessions);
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
  if (!chain || chain.step !== role) return undefined;
  return { host, chain };
}

/** A restart cut this conversation's run off; clear the chain it was the current step of. */
export async function clearChainCutOffIn(meta: ConversationMeta): Promise<void> {
  const step = chainStepRunBy(meta);
  if (step) await clearMatchingChainLater(step.host, step.chain);
}

/**
 * Advance the host's placement chain when its current step's run ends.
 * `finished` starts the next session, or releases the root after polish.
 * Any other ending clears the chain and leaves the root's stamp as it is.
 * Returns false when this run is not the chain's current step.
 */
export async function classifyPlacementRun(
  conversationId: string,
  outcome: TaskingRunOutcome,
  sessions: ConversationMessageSessions,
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

  const advanced = await serialize(() => {
    if (!samePlacement(host.readChain(), chain)) return false;
    host.writeChain({ ...chain, step: next });
    return true;
  });
  if (!advanced) return true;

  try {
    await host.startStep({ ...chain, step: next }, sessions);
  } catch (error) {
    // A follow-up that does not start must not leave the chain set, or the
    // row cannot be started again.
    console.error(
      `placement chain on effort ${host.id} did not start ${next}`,
      error,
    );
    await clearMatchingChainLater(host, chain);
  }
  return true;
}
