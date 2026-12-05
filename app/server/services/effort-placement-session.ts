import { z } from "zod";
import type {
  EffortPlacementAction,
  PlacementAction,
} from "../../src/features/issues/lib/placement-actions.js";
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
import type { DecomposerSlot } from "../decomposer-slots.js";
import type { Effort } from "../schemas/effort.js";
import { shapeGateSchema, type ShapeGate } from "../schemas/work-root-proposal.js";
import {
  formatZodError,
  outlineChannelForRole,
  type ConversationMeta,
} from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import {
  createIssueChannelSession,
  startIssueChannelSession,
  type CreateIssueChannelSessionInput,
  type FirstPrompt,
} from "./conversations.js";
import { decomposerModels } from "./decomposer-models.js";
import { assertEmptyRequestBody } from "./empty-request-body.js";
import { IssueError } from "./errors.js";
import { readEffort, writeEffort } from "./effort-store.js";
import { placementStepSession, type PlacementHost } from "./placement-host.js";

const redecomposeRequestSchema = z
  .object({ shapeGate: shapeGateSchema.default("off") })
  .strict();

const decomposeRequestSchema = redecomposeRequestSchema
  .extend({ from: z.number().int().positive().optional() })
  .strict();

function parseRequest<T>(schema: z.ZodType<T>, body: unknown, label: string): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, label));
  }
  return parsed.data;
}

/**
 * Body of `POST /outline/decompose`. Optional `from` is a saved version the
 * new root starts after, and `shapeGate` defaults to `off`. The Effort
 * stores `executionGate` and `mergePolicy`, so a body that carries either is
 * refused.
 */
export function parseDecomposeRequest(body: unknown): { from?: number; shapeGate: ShapeGate } {
  return parseRequest(decomposeRequestSchema, body, "invalid decompose body");
}

/** What `POST /roots/:rootId/<action>` asks `placeOutline` for. */
export type PlacementRequest =
  | { action: "redecompose"; shapeGate: ShapeGate }
  | { action: PlacementAction };

/**
 * Body of `POST /roots/:rootId/update`, `/reconcile`, and `/redecompose`.
 * Redecompose takes `shapeGate`, default `off`; any other field is refused.
 */
export function parsePlacementRequest(
  action: EffortPlacementAction,
  body: unknown,
): PlacementRequest {
  if (action === "redecompose") {
    return { action, ...parseRequest(redecomposeRequestSchema, body, "invalid placement body") };
  }
  assertEmptyRequestBody(body, "invalid placement body");
  return { action };
}

/**
 * Decomposer shaping, then filling, the work root its start creates, from
 * one outline version. A Redecompose names `previousRootId`, the root it was
 * started from, and `from`, the newest version a previous root covers.
 */
export type EffortDecomposeSession = {
  role: "decomposer";
  mode: "decompose";
  version: number;
  from?: number;
  previousRootId?: string;
  executionGate: OutlineExecutionGate;
  shapeGate: ShapeGate;
};

/** A decompose session's first turn: the work root it shapes, in `DECOMPOSITION_SLOT`. */
type EffortShapingSession = EffortDecomposeSession & { rootId: string };

/** A session on an Effort's decomposition channel that places outline work on its roots. */
type EffortPlacementSession = OutlinePlacementStep | EffortShapingSession;

/** The proposal slot a decomposition's decomposer shapes. */
export const DECOMPOSITION_SLOT: DecomposerSlot = "primary";

/** Decomposer start for one Effort outline version, from its stored execution gate. */
export function decomposerSessionFromEffort(
  effort: Effort,
  version: number,
  shapeGate: ShapeGate,
): EffortDecomposeSession {
  return {
    role: "decomposer",
    mode: "decompose",
    version,
    executionGate: resolveExecutionGate(
      effort.executionGate,
      effort.codeApprovalRequired,
    ),
    shapeGate,
  };
}

function placementMessage(effortId: string, input: EffortPlacementSession): string {
  if (input.role === "decomposer" && input.mode === "decompose") {
    return outlineDecomposerSessionMessage({
      effortId,
      version: input.version,
      from: input.from,
      previousRootId: input.previousRootId,
      rootId: input.rootId,
      shapeGate: input.shapeGate,
      slot: DECOMPOSITION_SLOT,
      executionGate: input.executionGate,
    });
  }
  return outlinePlacementStepMessage({ effortId }, input);
}

function placementSessionInput(effort: Effort, input: EffortPlacementSession) {
  const updateMode = input.role === "decomposer" && input.mode === "update";
  return {
    projectId: effort.partOf,
    title: outlinePlanningSessionTitle(
      input.role,
      effort.title,
      updateMode ? "update" : undefined,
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

/** Open a placement step's session on an Effort's decomposition channel and start its first turn. */
export function startEffortPlacementSession(
  effortId: string,
  input: OutlinePlacementStep,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  return startIssueChannelSession(placementSessionInput(readEffort(effortId), input), sessions);
}

/** The session input of a decomposer whose first turn shapes work root `rootId`. */
export function decomposerSessionInput(
  effort: Effort,
  session: EffortDecomposeSession,
  rootId: string,
): CreateIssueChannelSessionInput {
  return placementSessionInput(effort, { ...session, rootId });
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
