import { z } from "zod";
import { outlineChannelForRole } from "../../src/features/issues/lib/outline-session-role.js";
import type { Effort } from "../schemas/effort.js";
import { formatZodError } from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { refuseIfChannelBusy } from "./conversations.js";
import { latestOutlineVersion } from "./effort-outline.js";
import { startEffortDecomposition, type DecompositionPlan } from "./effort-decomposition.js";
import { decomposerSessionFromEffort } from "./effort-placement-session.js";
import { readEffort, writeEffort } from "./effort-store.js";
import { parsedEffort } from "./efforts.js";
import { errorAfterCommit, IssueError } from "./errors.js";
import { serialize } from "./issues.js";
import {
  codeGateVerdictSchema,
  type CodeGateVerdict,
  type ConcludePlanResult,
} from "./plan-conclude.js";
import { requireProjectWorkspace } from "./project-workspace.js";

const concludeRequestSchema = z
  .object({
    verdict: codeGateVerdictSchema,
  })
  .strict();

export type ConcludeEffortRequest = z.infer<typeof concludeRequestSchema>;

/** Body of `POST /issues/:effortId/conclude`. Unknown fields are refused. */
export function parseConcludeEffortRequest(body: unknown): ConcludeEffortRequest {
  const parsed = concludeRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError(
      "validation",
      formatZodError(parsed.error, "invalid conclude body"),
    );
  }
  return parsed.data;
}

type DecomposerStart = {
  partOf: string;
};

/** Conclude's decomposer shapes the latest outline version with the shape gate off. */
const concludeDecompositionPlan: DecompositionPlan = (effort) =>
  decomposerSessionFromEffort(effort, latestOutlineVersion(effort.id), {
    shapeGate: "off",
    secondProposal: false,
  });

/**
 * Record the code-gate verdict on an Effort and start a decomposer when the
 * gates say so. The Effort stays unarchived. The write commits before the
 * session starts, so a failed start leaves the Effort concluded.
 */
export async function concludeEffort(
  effortId: string,
  request: ConcludeEffortRequest,
  sessions: ConversationMessageSessions,
): Promise<ConcludePlanResult> {
  const prepared = await serialize((): PreparedConclude => {
    const effort = readEffort(effortId);
    if (effort.archived) {
      throw new IssueError("validation", `effort "${effort.id}" is archived`);
    }
    if (effort.concludedAt !== undefined) {
      throw new IssueError(
        "validation",
        `effort "${effort.id}" is already concluded`,
      );
    }
    refuseIfChannelBusy(
      effort.id,
      outlineChannelForRole("decomposer"),
      sessions,
    );
    const now = new Date().toISOString();
    const written = concludeWrite(effort, request.verdict, now);
    writeEffort(written.effort);
    return { concludedAt: now, start: written.start };
  });

  const { start, ...concluded } = prepared;
  if (!start) return concluded;

  try {
    requireProjectWorkspace(start.partOf);
    const meta = await startEffortDecomposition(effortId, concludeDecompositionPlan, sessions);
    return { ...concluded, sessionId: meta.id };
  } catch (error) {
    throw errorAfterCommit(
      error,
      `effort "${effortId}" concluded, but the decomposer did not start`,
    );
  }
}

/** Whether conclude starts a decomposer: in band, and the decomposition gate is off. */
function planGatesAllowDecomposer(effort: Effort): boolean {
  return !effort.outOfBand && !effort.decompositionGate;
}

type PreparedConclude = {
  concludedAt: string;
  start?: DecomposerStart;
};

function concludeWrite(
  effort: Effort,
  verdict: CodeGateVerdict,
  now: string,
): { effort: Effort; start?: DecomposerStart } {
  const next = parsedEffort({
    ...effort,
    codeApprovalRequired: verdict === "gated",
    concludedAt: now,
  });
  if (!planGatesAllowDecomposer(effort)) return { effort: next };
  return { effort: next, start: { partOf: next.partOf } };
}
