import type { EffortPulse } from "../../src/features/issues/lib/effort-asks.js";
import { pulseOf, type EffortLifecycle } from "../../src/features/issues/lib/effort-lifecycle.js";
import { outlineSessionRoleLabel } from "../../src/features/issues/lib/outline-session-role.js";
import { pullRequestSummary } from "../../src/features/issues/lib/pull-request-summary.js";
import type { ConversationChannel, ConversationMeta } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import { effortArtifacts } from "./effort-artifacts.js";
import {
  deriveEffortLifecycle,
  type LifecycleFacts,
  type LifecycleSession,
} from "./effort-lifecycle.js";
import { latestOutlineVersionIfAny } from "./effort-outline.js";
import {
  effortContents,
  loadEffortBoard,
  type EffortBoard,
  type EffortContents,
} from "./effort-board.js";
import { readEffort } from "./effort-store.js";
import { readAuthorRunState } from "./outline-mockup-store.js";
import { readPrFactsCache } from "./pr-facts-cache.js";
import { hasReadyProposal } from "./proposal-slot-store.js";
import { readLiveRun } from "./run-live.js";
import { lastTurnFromTranscriptFile, readTranscriptPage } from "./transcript-page.js";

const EFFORT_CHANNELS: ReadonlySet<ConversationChannel | undefined> = new Set([
  "planning",
  "decomposition",
  "mockups",
]);

const CHANNEL_ROLES: Partial<Record<ConversationChannel, string>> = {
  planning: "Planner",
  decomposition: "Decomposer",
  mockups: "Mockup author",
  implementing: "Coordinator",
};

/** What the live run is doing, from the newest event of its current turn. */
function liveActivity(conversationId: string): string {
  const { events } = readTranscriptPage(conversationId, { limit: 20 });
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.type === "tool_call") return event.name ?? "Running a tool";
    if (event.type === "thinking") return "Thinking";
    if (event.type === "assistant" && event.text.trim() !== "") {
      return event.text.trim().split("\n")[0];
    }
    if (event.type === "prompt") break;
  }
  return "Working";
}

function sessionOf(meta: ConversationMeta & { issueId: string; channel: ConversationChannel }) {
  const live = readLiveRun(meta.id);
  const lastTurn = meta.lastTurn ?? lastTurnFromTranscriptFile(meta.id);
  const session: LifecycleSession = {
    id: meta.id,
    role:
      meta.channel !== "implementing" && meta.outlineRole !== undefined
        ? outlineSessionRoleLabel(meta.outlineRole)
        : (CHANNEL_ROLES[meta.channel] ?? meta.channel),
    channel: meta.channel,
    ...(meta.outlineRole !== undefined ? { outlineRole: meta.outlineRole } : {}),
    issueId: meta.issueId,
    archived: meta.archived === true,
    createdAt: meta.createdAt,
    ...(lastTurn ? { lastTurn } : {}),
    // Markers written before runs recorded their start carry no `startedAt`.
    ...(live
      ? { live: { startedAt: live.startedAt ?? meta.updatedAt, activity: liveActivity(meta.id) } }
      : {}),
  };
  return session;
}

function lifecycleSessions(
  effort: Effort,
  metas: readonly ConversationMeta[],
  contents: EffortContents,
): LifecycleSession[] {
  const rootIds = new Set(contents.roots.map((root) => root.id));
  return metas
    .filter(
      (meta): meta is ConversationMeta & { issueId: string; channel: ConversationChannel } =>
        meta.issueId !== undefined &&
        meta.channel !== undefined &&
        ((meta.issueId === effort.id && EFFORT_CHANNELS.has(meta.channel)) ||
          (meta.channel === "implementing" && rootIds.has(meta.issueId))),
    )
    .map(sessionOf)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function lifecycleFacts(
  effort: Effort,
  board: EffortBoard,
  contents: EffortContents,
): LifecycleFacts {
  const prFacts = readPrFactsCache(effort.partOf);
  return {
    ...contents,
    effort,
    issues: board.issues,
    derived: board.derived,
    hasIdea: effortArtifacts(effort.id).idea,
    latestOutline: latestOutlineVersionIfAny(effort.id),
    sessions: lifecycleSessions(effort, board.metas, contents),
    mockupDraftOpen: readAuthorRunState(effort.id) === "running",
    proposalReady: hasReadyProposal,
    storyMerge: (story) => {
      const facts = prFacts[story.id];
      if (facts === undefined || "reason" in facts) return undefined;
      return pullRequestSummary(facts, story.merged).merge;
    },
  };
}

/** Facts the lifecycle and the stage Runs list are both derived from. */
export function effortLifecycleFacts(effortId: string): LifecycleFacts {
  const effort = readEffort(effortId);
  const board = loadEffortBoard();
  return lifecycleFacts(effort, board, effortContents(board.issues, effort.id));
}

export function effortLifecycleOn(
  effort: Effort,
  board: EffortBoard,
  contents: EffortContents = effortContents(board.issues, effort.id),
): EffortLifecycle {
  return deriveEffortLifecycle(lifecycleFacts(effort, board, contents));
}

/** The Effort's lifecycle, as its detail and `issue effort get <id> lifecycle` carry it. */
export function effortLifecycle(effortId: string): EffortLifecycle {
  return deriveEffortLifecycle(effortLifecycleFacts(effortId));
}

/** Cockpit rows' `activity`, `asks`, and `merged`. */
export function effortPulseOn(
  effort: Effort,
  board: EffortBoard,
  contents: EffortContents = effortContents(board.issues, effort.id),
): EffortPulse {
  return pulseOf(effortLifecycleOn(effort, board, contents));
}

/** `issue effort get <id> activity`, `asks`, and `merged`. */
export function effortPulse(effortId: string): EffortPulse {
  return pulseOf(effortLifecycle(effortId));
}
