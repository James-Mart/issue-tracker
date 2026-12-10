import { writeFileSync } from "fs";
import { join } from "path";
import { conversationsDir } from "../config.js";
import type { ConversationChannel, ConversationMeta } from "../schemas.js";
import type { AgentSessions } from "./agent-sessions.js";
import { storedConversationMetas } from "./conversation-ids.js";
import { IssueError } from "./errors.js";

export type BusyLookup = Pick<AgentSessions, "isBusy">;

/**
 * Conversation metadata for this process. The first use loads every readable
 * `meta.json`; later reads come from the map. Meta writes go through
 * `persistConversationMeta`, which updates the file and the map together.
 */
let indexed: Map<string, ConversationMeta> | undefined;

function index(): Map<string, ConversationMeta> {
  if (!indexed) {
    indexed = new Map(
      storedConversationMetas().map((meta) => [meta.id, meta]),
    );
  }
  return indexed;
}

export function listIndexedConversationMetas(): ConversationMeta[] {
  return [...index().values()];
}

export function listSortedConversationMetas(): ConversationMeta[] {
  return listIndexedConversationMetas().sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
}

/**
 * Archive a conversation with no live or starting run; a busy one is refused
 * with a `conflict` {@link IssueError}. `meta` must be read in the same
 * synchronous write step, such as a `serialize()` turn.
 */
export function archiveIdleConversation(
  meta: ConversationMeta,
  sessions: BusyLookup,
): ConversationMeta {
  if (sessions.isBusy(meta.id)) {
    throw new IssueError(
      "conflict",
      `conversation "${meta.id}" has a live or starting run`,
    );
  }
  const archived = {
    ...meta,
    archived: true,
    updatedAt: new Date().toISOString(),
  };
  persistConversationMeta(archived);
  return archived;
}

/** Open session on `channel` for `issueId`. */
export function isOpenChannelSession(
  session: ConversationMeta,
  channel: ConversationChannel,
  issueId: string,
): boolean {
  return (
    session.issueId === issueId &&
    session.channel === channel &&
    !session.archived
  );
}

/** Non-archived sessions a new session on `issueId` + `channel` replaces. */
export function channelPredecessors(
  issueId: string,
  channel: ConversationChannel,
): ConversationMeta[] {
  return listIndexedConversationMetas().filter((existing) =>
    isOpenChannelSession(existing, channel, issueId),
  );
}

/** Whether an open session on `issueId` + `channel` has a live or starting run. */
export function channelHasBusySession(
  issueId: string,
  channel: ConversationChannel,
  busy: BusyLookup,
): boolean {
  return channelPredecessors(issueId, channel).some((existing) => busy.isBusy(existing.id));
}

/** Write `meta.json` and keep the in-memory index on the same object. */
export function persistConversationMeta(meta: ConversationMeta): void {
  writeFileSync(
    join(conversationsDir, meta.id, "meta.json"),
    `${JSON.stringify(meta, null, 2)}\n`,
  );
  index().set(meta.id, meta);
}

/** Anchor every conversation on issue `from` to `to`, the id that issue was renamed to. */
export function repointConversationAnchors(from: string, to: string): void {
  for (const meta of listIndexedConversationMetas()) {
    if (meta.issueId === from) persistConversationMeta({ ...meta, issueId: to });
  }
}

/** Drop one conversation after the service has deleted its directory. */
export function forgetConversationMeta(id: string): void {
  indexed?.delete(id);
}

/** Drop the whole index so the next read reloads every `meta.json` from disk. */
export function resetConversationMetaIndexForTests(): void {
  indexed = undefined;
}
