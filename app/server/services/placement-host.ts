import type { OutlinePlacementStep } from "../../src/features/issues/lib/outline-planning-launch.js";
import type { ConversationMeta } from "../schemas.js";
import type { PlacementChain } from "../schemas/placement-chain.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { IssueError } from "./errors.js";

/**
 * Where one placement chain is stored, and how its step sessions start: an
 * outline, or an Effort. Its sessions run on that issue's decomposition
 * channel.
 */
export interface PlacementHost {
  kind: "outline" | "effort";
  id: string;
  readChain(): PlacementChain | undefined;
  /** Store `chain`, or clear the stored one. Caller holds `serialize()`. */
  writeChain(chain: PlacementChain | undefined): void;
  startStep(
    chain: PlacementChain,
    sessions: ConversationMessageSessions,
  ): Promise<ConversationMeta>;
}

/** The session a chain's current step opens on its host. */
export function placementStepSession(chain: PlacementChain): OutlinePlacementStep {
  if (chain.step === "decomposer") {
    return { role: "decomposer", mode: "update", version: chain.version, rootId: chain.root };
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
 * stored. The chain advances on any finished decomposer run on its host, so
 * its own decomposer step must be the only one.
 */
export function requireNoPlacement(
  kind: PlacementHost["kind"],
  id: string,
  chain: PlacementChain | undefined,
): void {
  if (chain) {
    throw new IssueError("conflict", `${kind} "${id}" has a placement in progress`);
  }
}
