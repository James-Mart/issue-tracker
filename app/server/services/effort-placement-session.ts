import {
  outlineDecomposerSessionMessage,
  outlinePlacementStepMessage,
  outlinePlanningSessionModel,
  outlinePlanningSessionTitle,
  resolveExecutionGate,
  type OutlineExecutionGate,
  type OutlinePlacementStep,
} from "../../src/features/issues/lib/outline-planning-launch.js";
import type { Effort } from "../schemas/effort.js";
import { outlineChannelForRole, type ConversationMeta } from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { startIssueChannelSession } from "./conversations.js";
import { readEffort, writeEffort } from "./effort-store.js";
import {
  placementStepSession,
  requireNoPlacement,
  type PlacementHost,
} from "./placement-host.js";

/** Decomposer minting a work root in the Effort from one outline version. */
export type EffortDecomposeSession = {
  role: "decomposer";
  mode: "decompose";
  version: number;
  executionGate: OutlineExecutionGate;
  mergePolicy?: string;
};

/** Decomposer minting a new work root after every root of the Effort is merged or archived. */
export type EffortRedecomposeSession = {
  role: "decomposer";
  mode: "redecompose";
  version: number;
  /** Newest version a previous root covers. Absent when none covers one. */
  from?: number;
  previousRootId: string;
  executionGate: OutlineExecutionGate;
};

/** A session on an Effort's decomposition channel that places outline work on its roots. */
export type EffortPlacementSession =
  | OutlinePlacementStep
  | EffortDecomposeSession
  | EffortRedecomposeSession;

/** Decomposer start for one Effort outline version, from its stored gate and merge policy. */
export function decomposerSessionFromEffort(
  effort: Effort,
  version: number,
): EffortDecomposeSession {
  return {
    role: "decomposer",
    mode: "decompose",
    version,
    executionGate: resolveExecutionGate(
      effort.executionGate,
      effort.codeApprovalRequired,
    ),
    mergePolicy: effort.mergePolicy,
  };
}

function placementMessage(effortId: string, input: EffortPlacementSession): string {
  if (input.role === "decomposer" && input.mode === "redecompose") {
    return outlineDecomposerSessionMessage({
      effortId,
      version: input.version,
      from: input.from,
      previousRootId: input.previousRootId,
      executionGate: input.executionGate,
    });
  }
  if (input.role === "decomposer" && input.mode === "decompose") {
    return outlineDecomposerSessionMessage({
      effortId,
      version: input.version,
      executionGate: input.executionGate,
      mergePolicy: input.mergePolicy,
    });
  }
  return outlinePlacementStepMessage({ effortId }, input);
}

/** Open a placement session on an Effort's decomposition channel and start its first turn. */
export function startEffortPlacementSession(
  effortId: string,
  input: EffortPlacementSession,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  const effort = readEffort(effortId);
  if (input.role === "decomposer" && input.mode === "decompose") {
    requireNoPlacement("effort", effort.id, effort.placementChain);
  }
  const update = input.role === "decomposer" && input.mode === "update";
  return startIssueChannelSession(
    {
      projectId: effort.partOf,
      title: outlinePlanningSessionTitle(
        input.role,
        effort.title,
        update ? "update" : undefined,
      ),
      model: outlinePlanningSessionModel(effort.stakeholder),
      issueId: effort.id,
      channel: outlineChannelForRole(input.role),
      outlineRole: input.role,
      message: placementMessage(effort.id, input),
    },
    sessions,
  );
}

/** The Effort's placement chain lives in its `effort.json`. */
export function effortPlacementHost(effortId: string): PlacementHost {
  return {
    kind: "effort",
    id: effortId,
    readChain: () => readEffort(effortId).placementChain,
    writeChain: (chain) => {
      const { placementChain: _chain, ...effort } = readEffort(effortId);
      writeEffort(chain ? { ...effort, placementChain: chain } : effort);
    },
    startStep: (chain, sessions) =>
      startEffortPlacementSession(effortId, placementStepSession(chain), sessions),
  };
}
