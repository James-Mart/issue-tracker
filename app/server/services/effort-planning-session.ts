import { z } from "zod";
import {
  effortPlanningSessionMessage,
  type EffortPlanningFollowUp,
} from "../../src/features/issues/lib/effort-planning-launch.js";
import { outlinePlanningSessionModel } from "../../src/features/issues/lib/outline-planning-launch.js";
import { planningSessionTitle } from "../../src/features/issues/lib/planning-launch.js";
import { formatZodError, type ConversationMeta } from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { startIssueChannelSession } from "./conversations.js";
import { latestOutlineVersion, outlineVersionExists } from "./effort-outline.js";
import { readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { resolveRetiredPinId } from "./model-pins.js";

const requestSchema = z
  .object({ brief: z.string().optional(), model: z.string().min(1).optional() })
  .strict();

export type EffortPlanningSessionRequest = z.infer<typeof requestSchema>;

/** Body of `POST /planning/sessions` on an Effort. Unknown fields are refused. */
export function parseEffortPlanningSessionRequest(
  body: unknown,
): EffortPlanningSessionRequest {
  const parsed = requestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError(
      "validation",
      formatZodError(parsed.error, "invalid planning session body"),
    );
  }
  return parsed.data;
}

/**
 * Without a brief the session grills the idea into outline version 1, so the
 * Effort must have no outline yet. A brief follows up on the latest version.
 */
function followUpFor(
  effortId: string,
  brief: string | undefined,
): EffortPlanningFollowUp | undefined {
  if (brief === undefined) {
    if (outlineVersionExists(effortId)) {
      throw new IssueError(
        "conflict",
        `effort "${effortId}" already has an outline; a follow-up needs a brief`,
      );
    }
    return undefined;
  }
  const trimmed = brief.trim();
  if (trimmed === "") throw new IssueError("validation", "brief is empty");
  return { version: latestOutlineVersion(effortId), brief: trimmed };
}

/**
 * Open a planner session on an Effort's planning channel and start its first
 * turn. A grill on an Effort with a stakeholder runs auto-plan on the
 * stakeholder's pin (resolving a retired built-in stakeholder through its
 * successor chain); any other run uses `request.model` when present,
 * otherwise `outlinePlanningSessionModel(effort.stakeholder)`.
 */
export async function startEffortPlanningSession(
  effortId: string,
  request: EffortPlanningSessionRequest,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  const effort = readEffort(effortId);
  const followUp = followUpFor(effort.id, request.brief);
  const autoPlanModel =
    followUp === undefined && effort.stakeholder !== undefined
      ? resolveRetiredPinId(effort.stakeholder.trim())
      : undefined;
  if (autoPlanModel !== undefined && request.model !== undefined) {
    throw new IssueError(
      "conflict",
      `effort "${effort.id}" is auto-planned on its stakeholder's model; clear the stakeholder to pick a planner model`,
    );
  }
  return startIssueChannelSession(
    {
      projectId: effort.partOf,
      title: planningSessionTitle(effort.title),
      model:
        autoPlanModel ??
        request.model ??
        outlinePlanningSessionModel(effort.stakeholder),
      issueId: effort.id,
      channel: "planning",
      outlineRole: "planner",
      message: effortPlanningSessionMessage(effort, followUp),
    },
    sessions,
  );
}
