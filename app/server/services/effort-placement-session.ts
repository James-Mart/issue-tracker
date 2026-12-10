import { z } from "zod";
import type {
  EffortPlacementAction,
  PlacementAction,
} from "../../src/features/issues/lib/placement-actions.js";
import {
  outlineCheckSessionMessage,
  outlineDecomposerSessionMessage,
  outlineDeriveSessionMessage,
  outlinePlacementSessionModel,
  outlinePlacementStepMessage,
  outlinePlanningSessionModel,
  outlinePlanningSessionTitle,
  resolveExecutionGate,
  type OutlineCheckSessionInput,
  type OutlineExecutionGate,
  type OutlinePlacementStep,
} from "../../src/features/issues/lib/outline-planning-launch.js";
import { outlineManifestRoleId } from "../../src/features/issues/lib/outline-session-role.js";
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

const shapingRequestSchema = z
  .object({ shapeGate: shapeGateSchema.default("off") })
  .strict();

/**
 * How a decomposition or derive that creates a work root shapes it: the
 * shape gate, and whether the secondary decomposer shapes a second proposal
 * beside the primary's.
 */
export type NewRootShaping = { shapeGate: ShapeGate; secondProposal: boolean };

const newRootShapingRequestSchema = shapingRequestSchema
  .extend({ secondProposal: z.boolean().default(false) })
  .strict();

const decomposeRequestSchema = newRootShapingRequestSchema
  .extend({ from: z.number().int().positive().optional() })
  .strict();

function parseRequest<T>(schema: z.ZodType<T>, body: unknown, label: string): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, label));
  }
  return parsed.data;
}

/** A second proposal waits for Approve beside the first, so it is refused with the shape gate off. */
function parseNewRootShaping<T extends NewRootShaping>(
  schema: z.ZodType<T>,
  body: unknown,
  label: string,
): T {
  const request = parseRequest(schema, body, label);
  if (request.secondProposal && request.shapeGate === "off") {
    throw new IssueError("validation", `${label}: secondProposal needs shapeGate "on"`);
  }
  return request;
}

/**
 * Body of `POST /outline/decompose`. Optional `from` is a saved version the
 * new root starts after, `shapeGate` defaults to `off`, and `secondProposal`
 * defaults to false and needs the gate on. The Effort stores `executionGate`
 * and `mergePolicy`, so a body that carries either is refused.
 */
export function parseDecomposeRequest(body: unknown): NewRootShaping & { from?: number } {
  return parseNewRootShaping(decomposeRequestSchema, body, "invalid decompose body");
}

const deriveRequestSchema = newRootShapingRequestSchema
  .extend({ shapeGate: shapeGateSchema.default("on") })
  .strict();

/**
 * Body of `POST /roots/:rootId/derive`, and the options of `issue root
 * derive`. `shapeGate` defaults to `on`, and `secondProposal` defaults to
 * false and needs the gate on. Any other field is refused.
 */
export function parseDeriveRequest(body: unknown): NewRootShaping {
  return parseNewRootShaping(deriveRequestSchema, body, "invalid derive body");
}

/** What `POST /roots/:rootId/<action>` asks `placeOutline` for. */
export type PlacementRequest =
  | ({ action: "redecompose" } & NewRootShaping)
  | { action: "update"; shapeGate: ShapeGate }
  | { action: Exclude<PlacementAction, "update"> };

/**
 * Body of `POST /roots/:rootId/update`, `/reconcile`, `/polish`, and
 * `/redecompose`. Update and Redecompose take `shapeGate`, default `off`.
 * Redecompose also takes `secondProposal`, as `parseDecomposeRequest` does;
 * an Update has one proposal. Reconcile only and Polish only take `{}`. Any
 * other field is refused.
 */
export function parsePlacementRequest(
  action: EffortPlacementAction,
  body: unknown,
): PlacementRequest {
  const label = "invalid placement body";
  if (action === "redecompose") {
    return { action, ...parseNewRootShaping(newRootShapingRequestSchema, body, label) };
  }
  if (action === "update") {
    return { action, ...parseRequest(shapingRequestSchema, body, label) };
  }
  assertEmptyRequestBody(body, label);
  return { action };
}

/**
 * Decomposer shaping, then filling, the work root its start creates, from
 * one outline version. A Redecompose names `previousRootId`, the root it was
 * started from, and `from`, the newest version a previous root covers. With
 * `secondProposal`, the secondary decomposer shapes the same work root
 * beside the primary.
 */
export type EffortDecomposeSession = NewRootShaping & {
  role: "decomposer";
  mode: "decompose";
  version: number;
  from?: number;
  previousRootId?: string;
  executionGate: OutlineExecutionGate;
};

/**
 * Decomposer shaping, then filling, the derived work root its start minted
 * from work root `source`. `version`, when present, is the outline version
 * its shaped Stories and their Tasks cover. With `secondProposal`, the
 * secondary decomposer shapes the same work root beside the primary.
 */
export type EffortDeriveSession = NewRootShaping & {
  role: "decomposer";
  mode: "derive";
  source: string;
  version?: number;
  executionGate: OutlineExecutionGate;
};

/** A decomposer that shapes the new work root its start creates. */
export type NewRootDecomposerSession = EffortDecomposeSession | EffortDeriveSession;

/** A shaping session's first turn: the work root it shapes, and the proposal slot it saves to. */
type EffortShapingSession = NewRootDecomposerSession & { rootId: string; slot: DecomposerSlot };

/** A session on an Effort's decomposition channel that places outline work on its roots. */
type EffortPlacementSession = OutlinePlacementStep | EffortShapingSession;

/** What every new-root decomposer start carries: `shaping`, and the Effort's stored execution gate. */
function newRootDecomposerStart(effort: Effort, shaping: NewRootShaping) {
  return {
    role: "decomposer" as const,
    executionGate: resolveExecutionGate(
      effort.executionGate,
      effort.codeApprovalRequired,
    ),
    shapeGate: shaping.shapeGate,
    secondProposal: shaping.secondProposal,
  };
}

/** Decomposer start for one Effort outline version, from its stored execution gate. */
export function decomposerSessionFromEffort(
  effort: Effort,
  version: number,
  shaping: NewRootShaping,
): EffortDecomposeSession {
  return { ...newRootDecomposerStart(effort, shaping), mode: "decompose", version };
}

/**
 * Decomposer start for a work root derived from `source`, covering
 * `version` when given, with the Effort's stored execution gate.
 */
export function deriveSessionFromEffort(
  effort: Effort,
  source: string,
  version: number | undefined,
  shaping: NewRootShaping,
): EffortDeriveSession {
  return {
    ...newRootDecomposerStart(effort, shaping),
    mode: "derive",
    source,
    ...(version !== undefined ? { version } : {}),
  };
}

function placementMessage(effortId: string, input: EffortPlacementSession): string {
  if (input.role === "decomposer" && input.mode === "derive") {
    return outlineDeriveSessionMessage({
      effortId,
      rootId: input.rootId,
      source: input.source,
      version: input.version,
      shapeGate: input.shapeGate,
      slot: input.slot,
      executionGate: input.executionGate,
    });
  }
  if (input.role === "decomposer" && input.mode === "decompose") {
    return outlineDecomposerSessionMessage({
      effortId,
      version: input.version,
      from: input.from,
      previousRootId: input.previousRootId,
      rootId: input.rootId,
      shapeGate: input.shapeGate,
      slot: input.slot,
      executionGate: input.executionGate,
    });
  }
  return outlinePlacementStepMessage({ effortId }, input);
}

function placementSessionInput(effort: Effort, input: EffortPlacementSession) {
  const titledMode =
    input.role === "decomposer" && input.mode !== "decompose" ? input.mode : undefined;
  return {
    projectId: effort.partOf,
    title: outlinePlanningSessionTitle(input.role, effort.title, titledMode),
    model: outlinePlacementSessionModel(
      input.role === "decomposer"
        ? { role: input.role, decomposerModel: decomposerModels()[input.slot] }
        : { role: input.role, stakeholder: effort.stakeholder },
    ),
    issueId: effort.id,
    channel: outlineChannelForRole(input.role),
    role: outlineManifestRoleId(input.role),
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

/**
 * Open a channel session and claim its first turn without starting it, so the
 * caller can record the conversation first. The caller starts `firstPrompt`
 * or releases its claim.
 */
async function createUnstartedSession(
  input: Parameters<typeof createIssueChannelSession>[0],
  sessions: ConversationMessageSessions,
  label: string,
): Promise<{ meta: ConversationMeta; firstPrompt: FirstPrompt }> {
  const { meta, firstPrompt } = await createIssueChannelSession(input, sessions);
  if (!firstPrompt) {
    throw new Error(`${label} session "${meta.id}" was created without a prompt`);
  }
  return { meta, firstPrompt };
}

/**
 * Open a placement step's session on an Effort's decomposition channel with
 * its first turn claimed but not started (see `createUnstartedSession`).
 */
export function createEffortPlacementSession(
  effortId: string,
  input: OutlinePlacementStep,
  sessions: ConversationMessageSessions,
): Promise<{ meta: ConversationMeta; firstPrompt: FirstPrompt }> {
  return createUnstartedSession(
    placementSessionInput(readEffort(effortId), input),
    sessions,
    "placement",
  );
}

/**
 * The session input of a decomposer whose first turn shapes work root
 * `rootId` in `slot`, on that slot's decomposer model.
 */
export function decomposerSessionInput(
  effort: Effort,
  session: NewRootDecomposerSession,
  rootId: string,
  slot: DecomposerSlot,
): CreateIssueChannelSessionInput {
  return placementSessionInput(effort, { ...session, rootId, slot });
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
    createStepSession: (chain, sessions) =>
      createEffortPlacementSession(effortId, placementStepSession(chain), sessions),
  };
}

/** A check session weighing review threads or synced commits against the Effort's outline. */
export type EffortCheckSession = OutlineCheckSessionInput;

/**
 * Open a check session on the Effort's decomposition channel with its first
 * turn claimed but not started (see `createUnstartedSession`).
 */
export function createEffortCheckSession(
  effortId: string,
  input: EffortCheckSession,
  sessions: ConversationMessageSessions,
): Promise<{ meta: ConversationMeta; firstPrompt: FirstPrompt }> {
  const effort = readEffort(effortId);
  return createUnstartedSession(
    {
      projectId: effort.partOf,
      title: outlinePlanningSessionTitle("check", effort.title),
      model: outlinePlanningSessionModel(effort.stakeholder),
      issueId: effort.id,
      channel: outlineChannelForRole("check"),
      role: outlineManifestRoleId("check"),
      outlineRole: "check",
      message: outlineCheckSessionMessage({ effortId: effort.id, ...input }),
    },
    sessions,
    "check",
  );
}
