import { outlinePlanningSessionTitle } from "../../src/features/issues/lib/outline-planning-launch.js";
import type {
  ConversationMeta,
  NestedStep,
  TranscriptEventInput,
} from "../schemas.js";
import { publishPlanningRunIssueFrame } from "./agent-sessions.js";
import { readAllTranscriptEvents } from "./conversation-transcript-seq.js";
import {
  appendEvent,
  archiveIdleConversation,
  channelPredecessors,
  persistDelegatedAgentSession,
  readConversationMeta,
  serialize,
  type BusyLookup,
} from "./conversations.js";
import { isEffortDirectory, readEffort } from "./effort-store.js";

/**
 * An Effort's Mockups session continues the mockup author its planning
 * conversation delegated to. The human prompts that same agent there, and
 * every run a delegation gives it is copied into the session's transcript,
 * so the session reads as the author's one conversation.
 */

export const MOCKUP_AUTHOR_ROLE = "issue-tracker-mockup-author";

/** While the planning run delegates, it holds the Effort's one live run. */
const NO_MOCKUPS_RUN_LIVE: BusyLookup = { isBusy: () => false };

export type MockupAuthorRun = {
  /** Conversation whose delegation ran the author. */
  conversationId: string;
  agentId: string;
  delegationId: string;
};

/** The Effort a planning conversation plans, or undefined. */
function plannedEffortId(conversationId: string): string | undefined {
  const meta = readConversationMeta(conversationId);
  if (meta.channel !== "planning" || !meta.issueId) return undefined;
  return isEffortDirectory(meta.issueId) ? meta.issueId : undefined;
}

function isAuthorSession(meta: ConversationMeta, run: MockupAuthorRun): boolean {
  return meta.agentId === run.agentId && meta.delegatedFrom === run.conversationId;
}

/**
 * The Effort's open Mockups session for this author, created on the author's
 * first run. A new author replaces the previous session.
 */
function ensureAuthorSession(
  effortId: string,
  run: MockupAuthorRun,
  model: string,
): Promise<ConversationMeta> {
  return serialize(() => {
    const open = channelPredecessors(effortId, "mockups");
    const existing = open.find((meta) => isAuthorSession(meta, run));
    if (existing) return existing;
    for (const meta of open) archiveIdleConversation(meta, NO_MOCKUPS_RUN_LIVE);
    const delegating = readConversationMeta(run.conversationId);
    return persistDelegatedAgentSession({
      title: outlinePlanningSessionTitle("mockup-author", readEffort(effortId).title),
      projectId: delegating.projectId,
      model,
      role: MOCKUP_AUTHOR_ROLE,
      agentId: run.agentId,
      delegatedFrom: run.conversationId,
      anchor: { issueId: effortId, channel: "mockups", outlineRole: "mockup-author" },
    });
  });
}

/** Copy the prompt a delegation gave the mockup author into its Mockups session. */
export async function recordMockupAuthorPrompt(
  run: MockupAuthorRun,
  prompt: string,
  model: string,
): Promise<void> {
  const effortId = plannedEffortId(run.conversationId);
  if (!effortId) return;
  const session = await ensureAuthorSession(effortId, run, model);
  await appendEvent(session.id, { type: "prompt", text: prompt });
  publishPlanningRunIssueFrame(effortId);
}

function mirroredEvent(step: NestedStep): TranscriptEventInput | undefined {
  switch (step.kind) {
    case "text":
      return { type: "assistant", text: step.text };
    case "thinking":
      return { type: "thinking", text: step.text };
    case "tool_call":
      return {
        type: "tool_call",
        callId: step.callId,
        status: step.status,
        ...(step.name !== undefined ? { name: step.name } : {}),
        ...(step.args !== undefined ? { args: step.args } : {}),
        ...(step.result !== undefined ? { result: step.result } : {}),
      };
    default:
      return undefined;
  }
}

/** Copy what the mockup author did in one delegated run into its Mockups session. */
export async function recordMockupAuthorRunEnd(run: MockupAuthorRun): Promise<void> {
  const effortId = plannedEffortId(run.conversationId);
  if (!effortId) return;
  const session = channelPredecessors(effortId, "mockups").find((meta) =>
    isAuthorSession(meta, run),
  );
  if (!session) return;
  for (const event of readAllTranscriptEvents(run.conversationId)) {
    if (event.type !== "subagent_update" || event.delegationId !== run.delegationId) continue;
    const mirrored = mirroredEvent(event.step);
    if (mirrored) await appendEvent(session.id, mirrored);
  }
  publishPlanningRunIssueFrame(effortId);
}
