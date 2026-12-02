import {
  stageRunRows,
  type StageRunRow,
  type StageRunStage,
} from "../../src/features/issues/lib/stage-runs.js";
import type { ConversationMeta } from "../schemas.js";
import { IssueError } from "./errors.js";
import { readConversationMeta } from "./conversations.js";
import { effortLifecycleFacts } from "./effort-lifecycle-facts.js";
import { ownedStageSessions } from "./effort-lifecycle.js";
import { isEffortDirectory } from "./effort-store.js";
import { readIssueOrThrow } from "./issues.js";

export type StageDiagram = {
  effortId: string;
  stage: StageRunStage;
};

/** Rows for one stage, oldest first. Polish inside Decompose stays on the decomposer's row. */
export function listStageRuns(effortId: string, stage: StageRunStage): StageRunRow[] {
  const facts = effortLifecycleFacts(effortId);
  const { sessions, rootMerged } = ownedStageSessions(facts, stage);
  return stageRunRows(stage, sessions, rootMerged);
}

/** Agent-run rows can name a conversation that has since been deleted. */
function readMeta(conversationId: string): ConversationMeta | undefined {
  try {
    return readConversationMeta(conversationId);
  } catch (err) {
    if (err instanceof IssueError && err.code === "not_found") return undefined;
    throw err;
  }
}

/** The Effort whose stage list would include this conversation, when one exists. */
function effortIdOf(meta: ConversationMeta): string | undefined {
  if (meta.channel === "implementing" && meta.issueId !== undefined) {
    try {
      const issue = readIssueOrThrow(meta.issueId);
      if (issue.kind !== "root") return undefined;
      return issue.effort;
    } catch (err) {
      // A run can outlive the root it was implementing.
      if (err instanceof IssueError && err.code === "not_found") return undefined;
      throw err;
    }
  }
  if (meta.issueId !== undefined && isEffortDirectory(meta.issueId)) return meta.issueId;
  return undefined;
}

const STAGE_ORDER: readonly StageRunStage[] = ["outline", "workRoot"];

/**
 * Conversations that have a row on an Effort stage, keyed by conversation id.
 * A conversation with no row is omitted, which drops its Diagram link.
 * Which stage lists a conversation is `listStageRuns`, not a second copy of
 * the lifecycle's ownership rules.
 */
export function stageDiagramsForConversations(
  conversationIds: readonly string[],
): Record<string, StageDiagram> {
  const cache = new Map<string, Set<string>>();
  const listedIds = (effortId: string, stage: StageRunStage): Set<string> => {
    const key = `${effortId}\0${stage}`;
    const hit = cache.get(key);
    if (hit) return hit;
    let ids = new Set<string>();
    try {
      if (isEffortDirectory(effortId)) {
        ids = new Set(listStageRuns(effortId, stage).map((row) => row.conversationId));
      }
    } catch (err) {
      // Conversation meta can name an Effort that has been removed.
      if (!(err instanceof IssueError) || err.code !== "not_found") throw err;
    }
    cache.set(key, ids);
    return ids;
  };

  const diagrams: Record<string, StageDiagram> = {};
  for (const conversationId of new Set(conversationIds)) {
    const meta = readMeta(conversationId);
    if (!meta) continue;
    const effortId = effortIdOf(meta);
    if (!effortId) continue;
    for (const stage of STAGE_ORDER) {
      if (!listedIds(effortId, stage).has(conversationId)) continue;
      diagrams[conversationId] = { effortId, stage };
      break;
    }
  }
  return diagrams;
}
