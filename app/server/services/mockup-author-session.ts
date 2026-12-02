import { outlinePlanningSessionTitle } from "../../src/features/issues/lib/outline-planning-launch.js";
import type {
  ConversationMeta,
  DelegationEnd,
  NestedStep,
  TranscriptEventInput,
} from "../schemas.js";
import { publishPlanningRunIssueFrame } from "./agent-sessions.js";
import {
  readAllTranscriptEvents,
  type SequencedTranscriptEvent,
} from "./conversation-transcript-seq.js";
import {
  appendErrorEvent,
  appendEvent,
  appendRunCancelled,
  archiveIdleConversation,
  channelPredecessors,
  persistDelegatedAgentSession,
  readConversationMeta,
  readDelegations,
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
 * first run seen here. A new author replaces the previous session.
 */
function ensureAuthorSession(
  effortId: string,
  run: MockupAuthorRun,
  model: string,
): Promise<{ session: ConversationMeta; created: boolean }> {
  return serialize(() => {
    const open = channelPredecessors(effortId, "mockups");
    const existing = open.find((meta) => isAuthorSession(meta, run));
    if (existing) return { session: existing, created: false };
    for (const meta of open) archiveIdleConversation(meta, NO_MOCKUPS_RUN_LIVE);
    const delegating = readConversationMeta(run.conversationId);
    const session = persistDelegatedAgentSession({
      title: outlinePlanningSessionTitle("mockup-author", readEffort(effortId).title),
      projectId: delegating.projectId,
      model,
      role: MOCKUP_AUTHOR_ROLE,
      agentId: run.agentId,
      delegatedFrom: run.conversationId,
      anchor: { issueId: effortId, channel: "mockups", outlineRole: "mockup-author" },
    });
    return { session, created: true };
  });
}

/** The prompt a `delegate` call gave its agent, whether the root or a nested agent made the call. */
function delegatedPrompt(event: SequencedTranscriptEvent): [string, string] | undefined {
  const call =
    event.type === "tool_call"
      ? event
      : event.type === "subagent_update" && event.step.kind === "tool_call"
        ? event.step
        : undefined;
  const args = call?.args as { args?: { prompt?: unknown } } | undefined;
  const prompt = args?.args?.prompt;
  return call && typeof prompt === "string" ? [call.callId, prompt] : undefined;
}

/**
 * Copy the author's runs that delegations gave it before its session existed,
 * so the session starts with the author's first prompt.
 */
async function copyEarlierRuns(sessionId: string, run: MockupAuthorRun): Promise<void> {
  const events = readAllTranscriptEvents(run.conversationId);
  const prompts = new Map(
    events.flatMap((event) => {
      const prompt = delegatedPrompt(event);
      return prompt ? [prompt] : [];
    }),
  );
  const earlier = readDelegations(run.conversationId).filter(
    (record) => record.agentId === run.agentId && record.delegationId !== run.delegationId,
  );
  for (const record of earlier) {
    const prompt = record.parentCallId ? prompts.get(record.parentCallId) : undefined;
    if (prompt !== undefined) await appendEvent(sessionId, { type: "prompt", text: prompt });
    await copyRunSteps(sessionId, events, record.delegationId);
  }
}

/** Copy the prompt a delegation gave the mockup author into its Mockups session. */
export async function recordMockupAuthorPrompt(
  run: MockupAuthorRun,
  prompt: string,
  model: string,
): Promise<void> {
  const effortId = plannedEffortId(run.conversationId);
  if (!effortId) return;
  const { session, created } = await ensureAuthorSession(effortId, run, model);
  if (created) await copyEarlierRuns(session.id, run);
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

async function copyRunSteps(
  sessionId: string,
  events: readonly SequencedTranscriptEvent[],
  delegationId: string,
): Promise<void> {
  for (const event of events) {
    if (event.type !== "subagent_update" || event.delegationId !== delegationId) continue;
    const mirrored = mirroredEvent(event.step);
    if (mirrored) await appendEvent(sessionId, mirrored);
  }
}

/**
 * Copy what the mockup author did in one delegated run into its Mockups
 * session, then how that run ended when it did not complete.
 */
export async function recordMockupAuthorRunEnd(
  run: MockupAuthorRun,
  ending: Pick<DelegationEnd, "status" | "failureClass">,
): Promise<void> {
  const effortId = plannedEffortId(run.conversationId);
  if (!effortId) return;
  const session = channelPredecessors(effortId, "mockups").find((meta) =>
    isAuthorSession(meta, run),
  );
  if (!session) return;
  await copyRunSteps(session.id, readAllTranscriptEvents(run.conversationId), run.delegationId);
  if (ending.failureClass === "cancelled") {
    await appendRunCancelled(session.id);
  } else if (ending.status === "error") {
    const cause = ending.failureClass !== undefined ? ` (${ending.failureClass})` : "";
    await appendErrorEvent(session.id, `The delegated mockup author run failed${cause}.`);
  }
  publishPlanningRunIssueFrame(effortId);
}
