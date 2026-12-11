import type { AgentSessions, StartClaim } from "./agent-sessions.js";
import {
  deliverLivePrompt,
  readConversationMeta,
  refuseIfSharedRunBusy,
  serialize,
  setPendingMessage,
  sharedRunChannels,
  startConversationPrompt,
} from "./conversations.js";
import {
  assertGuestAllowsAgentLaunch,
  GUEST_REFUSED_CONVERSATION_MESSAGE,
} from "./guest-agent-launch.js";
import { list, readIssueOrThrow } from "./issues.js";
import { refuseWhileOutlineCheckOpen } from "./outline-check-hold.js";
import { refuseWorkQueueConflict } from "./work-queue.js";
import { isWorkRootKind } from "../kind.js";

const MESSAGE_ROOT_PARKED = "parked";

export type ConversationMessageSessions = Pick<
  AgentSessions,
  "getActiveRun" | "sendPrompt" | "isBusy" | "claimStart"
>;

export type ConversationMessageDelivery =
  | { status: "steered" }
  | { status: "pending" }
  | { status: "started"; runId: string }
  | { status: "failed"; message: string };

/**
 * A new turn on an idle coordinator resumes coordination on its work root.
 * A parked root holds no implementing slot, so the turn must wait in the
 * queue: resume the root with the message as its note. A root held by an
 * open outline check refuses the turn until that check settles.
 */
function refuseIdleCoordinatorTurn(conversationId: string): void {
  const meta = readConversationMeta(conversationId);
  if (meta.channel !== "implementing" || !meta.issueId) return;
  const root = readIssueOrThrow(meta.issueId);
  if (!isWorkRootKind(root)) return;
  if (root.workParkedAt) {
    refuseWorkQueueConflict(
      MESSAGE_ROOT_PARKED,
      `work root "${root.title}" is parked; resume it to queue a message for its coordinator`,
    );
  }
  refuseWhileOutlineCheckOpen(root.id, list().derived);
}

/**
 * Deliver a user message the way `POST /api/conversations/:id/messages` does:
 * steer a live run, queue it when steer does not accept it, or start a turn
 * when the conversation is idle and its work root is neither parked nor held
 * by an open outline check.
 */
export async function postConversationMessage(
  conversationId: string,
  prompt: string,
  sessions: ConversationMessageSessions,
  options?: { attachments?: string[] },
): Promise<ConversationMessageDelivery> {
  const attachments = options?.attachments ?? [];
  const activeRun = sessions.getActiveRun(conversationId);
  if (activeRun) {
    assertGuestAllowsAgentLaunch(GUEST_REFUSED_CONVERSATION_MESSAGE);
    if (attachments.length > 0) {
      await setPendingMessage(conversationId, prompt, attachments);
      return { status: "pending" };
    }

    return {
      status: await deliverLivePrompt(conversationId, prompt, (text) =>
        activeRun.steer(text),
      ),
    };
  }

  refuseIdleCoordinatorTurn(conversationId);
  const result = await startIdleConversationTurn(conversationId, prompt, sessions, {
    attachments,
  });
  if (!result.ok) return { status: "failed", message: result.message };
  return { status: "started", runId: result.runId };
}

/**
 * Refuse while a channel sharing this conversation's live run is busy, and
 * claim this conversation's start in the same write turn so a start there
 * sees this one as busy. Conversations on other channels need no claim.
 */
function claimSharedRunTurn(
  conversationId: string,
  sessions: ConversationMessageSessions,
): Promise<StartClaim | undefined> {
  return serialize(() => {
    const { issueId, channel } = readConversationMeta(conversationId);
    if (!issueId || !channel || sharedRunChannels(channel).length === 0) {
      return undefined;
    }
    refuseIfSharedRunBusy(issueId, channel, sessions);
    return sessions.claimStart(conversationId);
  });
}

/**
 * Start a turn on an idle conversation. On an outline, a live run on another of
 * its channels refuses the turn with a `conflict` naming that channel.
 */
export async function startIdleConversationTurn(
  conversationId: string,
  prompt: string,
  sessions: ConversationMessageSessions,
  options?: { attachments?: string[] },
): ReturnType<typeof startConversationPrompt> {
  const claim = await claimSharedRunTurn(conversationId, sessions);
  try {
    return await startConversationPrompt(conversationId, prompt, sessions, options);
  } finally {
    claim?.release();
  }
}
