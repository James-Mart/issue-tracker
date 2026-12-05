import type { OutlinePlacementStep } from "../../src/features/issues/lib/outline-planning-launch.js";
import { DECOMPOSITION_SLOT } from "../decomposer-slots.js";
import type { ConversationMeta } from "../schemas.js";
import type { PlacementChain } from "../schemas/placement-chain.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import type { FirstPrompt } from "./conversations.js";
import { IssueError } from "./errors.js";

/**
 * Where one placement chain is stored, and how its step sessions open. Its
 * sessions run on that Effort's decomposition channel.
 */
export interface PlacementHost {
  /** The Effort id. */
  id: string;
  readChain(): PlacementChain | undefined;
  /** Store `chain`, or clear the stored one. Caller holds `serialize()`. */
  writeChain(chain: PlacementChain | undefined): void;
  /**
   * Open the session for `chain`'s step with its first turn claimed but not
   * started. The caller starts `firstPrompt` or releases its claim.
   */
  createStepSession(
    chain: PlacementChain,
    sessions: ConversationMessageSessions,
  ): Promise<{ meta: ConversationMeta; firstPrompt: FirstPrompt }>;
}

/** The session a chain's current step opens on its host. */
export function placementStepSession(chain: PlacementChain): OutlinePlacementStep {
  if (chain.step === "decomposer") {
    if (chain.shapeGate === undefined) {
      throw new Error(`update chain on work root "${chain.root}" stores no shape gate`);
    }
    return {
      role: "decomposer",
      mode: "update",
      version: chain.version,
      rootId: chain.root,
      shapeGate: chain.shapeGate,
      slot: DECOMPOSITION_SLOT,
    };
  }
  if (chain.step === "reconciler") {
    return { role: "reconciler", version: chain.version, rootId: chain.root };
  }
  return {
    role: "polish",
    version: chain.version,
    rootId: chain.root,
    ...(chain.from !== undefined ? { from: chain.from } : {}),
  };
}

/**
 * Refuse a decompose or a second placement while a per-root placement is
 * stored: an Effort holds one chain, and its steps own the decomposition
 * channel until the chain ends.
 */
export function requireNoPlacement(
  effortId: string,
  chain: PlacementChain | undefined,
): void {
  if (chain) {
    throw new IssueError("conflict", `effort "${effortId}" has a placement in progress`);
  }
}
