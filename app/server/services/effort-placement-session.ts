import { z } from "zod";
import {
  outlineCheckSessionMessage,
  outlineDecomposerSessionMessage,
  outlinePlacementSessionModel,
  outlinePlacementStepMessage,
  outlinePlanningSessionModel,
  outlinePlanningSessionTitle,
  resolveExecutionGate,
  type OutlineExecutionGate,
  type OutlinePlacementStep,
} from "../../src/features/issues/lib/outline-planning-launch.js";
import type { Effort } from "../schemas/effort.js";
import {
  formatZodError,
  outlineChannelForRole,
  type ConversationMeta,
} from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import {
  createIssueChannelSession,
  startIssueChannelSession,
  type FirstPrompt,
} from "./conversations.js";
import { decomposerModels } from "./decomposer-models.js";
import { assertEmptyRequestBody } from "./empty-request-body.js";
import { IssueError } from "./errors.js";
import { readEffort, writeEffort } from "./effort-store.js";
import {
  placementStepSession,
  requireNoPlacement,
  type PlacementHost,
} from "./placement-host.js";

const decomposeRequestSchema = z
  .object({
    from: z.number().int().positive().optional(),
  })
  .strict();

/**
 * Body of `POST /outline/decompose`. Optional `from` is a saved version the
 * new root starts after. The Effort stores `executionGate` and `mergePolicy`,
 * so a body that carries either is refused.
 */
export function parseDecomposeRequest(body: unknown): { from?: number } {
  const parsed = decomposeRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError(
      "validation",
      formatZodError(parsed.error, "invalid decompose body"),
    );
  }
  return parsed.data;
}

/** Body of `POST /roots/:rootId/update`, `/reconcile`, and `/redecompose`. Any field is refused. */
export function assertEmptyPlacementBody(body: unknown): void {
  assertEmptyRequestBody(body, "invalid placement body");
}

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

function placementSessionInput(effort: Effort, input: EffortPlacementSession) {
  const update = input.role === "decomposer" && input.mode === "update";
  return {
    projectId: effort.partOf,
    title: outlinePlanningSessionTitle(
      input.role,
      effort.title,
      update ? "update" : undefined,
    ),
    model: outlinePlacementSessionModel(
      input.role === "decomposer"
        ? {
            role: input.role,
            decomposerPrimary: decomposerModels().primary,
          }
        : { role: input.role, stakeholder: effort.stakeholder },
    ),
    issueId: effort.id,
    channel: outlineChannelForRole(input.role),
    outlineRole: input.role,
    message: placementMessage(effort.id, input),
  };
}

/** Open a placement session on an Effort's decomposition channel and start its first turn. */
export function startEffortPlacementSession(
  effortId: string,
  input: EffortPlacementSession,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  const effort = readEffort(effortId);
  if (input.role === "decomposer" && input.mode === "decompose") {
    requireNoPlacement(effort.id, effort.placementChain);
  }
  return startIssueChannelSession(placementSessionInput(effort, input), sessions);
}

/** The Effort's placement chain lives in its `effort.json`. */
export function effortPlacementHost(effortId: string): PlacementHost {
  return {
    id: effortId,
    readChain: () => readEffort(effortId).placementChain,
    writeChain: (chain) => {
      const { placementChain: _chain, ...effort } = readEffort(effortId);
      writeEffort(chain ? { ...effort, placementChain: chain } : effort);
    },
    createStepSession: async (chain, sessions) => {
      const { meta, firstPrompt } = await createIssueChannelSession(
        placementSessionInput(readEffort(effortId), placementStepSession(chain)),
        sessions,
      );
      if (!firstPrompt) {
        throw new Error(`placement session "${meta.id}" was created without a prompt`);
      }
      return { meta, firstPrompt };
    },
  };
}

/** A check session weighing submitted review threads against the Effort's outline. */
export type EffortCheckSession = {
  reviewId: string;
  submissionId: string;
  storyId: string;
  threadIds: readonly string[];
};

/**
 * Open a check session on the Effort's decomposition channel and claim its
 * first turn without starting it, so the caller can record the conversation
 * first. The caller starts `firstPrompt` or releases its claim.
 */
export async function createEffortCheckSession(
  effortId: string,
  input: EffortCheckSession,
  sessions: ConversationMessageSessions,
): Promise<{ meta: ConversationMeta; firstPrompt: FirstPrompt }> {
  const effort = readEffort(effortId);
  const { meta, firstPrompt } = await createIssueChannelSession(
    {
      projectId: effort.partOf,
      title: outlinePlanningSessionTitle("check", effort.title),
      model: outlinePlanningSessionModel(effort.stakeholder),
      issueId: effort.id,
      channel: outlineChannelForRole("check"),
      outlineRole: "check",
      message: outlineCheckSessionMessage({ effortId: effort.id, ...input }),
    },
    sessions,
  );
  if (!firstPrompt) {
    throw new Error(`check session "${meta.id}" was created without a prompt`);
  }
  return { meta, firstPrompt };
}
