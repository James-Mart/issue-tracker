import type { ConversationMessageSessions } from "./conversation-message.js";
import {
  clearWorkQueueFields,
  startIssueChannelSession,
} from "./conversations.js";
import { COMPOSER_25_PIN_ID } from "./model-pins.js";
import { requireProjectWorkspace } from "./project-workspace.js";

const IMPLEMENTING_COORDINATOR_ROLE = "issue-tracker-implementing-coordinator";

/**
 * Open an implementing session and start its first turn.
 * The caller supplies the full first-prompt text.
 */
export async function startImplementingChannelSession(
  input: {
    projectId: string;
    issueId: string;
    title: string;
    message: string;
  },
  sessions: ConversationMessageSessions,
): Promise<void> {
  requireProjectWorkspace(input.projectId);
  await startIssueChannelSession(
    {
      projectId: input.projectId,
      title: input.title,
      model: COMPOSER_25_PIN_ID,
      issueId: input.issueId,
      channel: "implementing",
      role: IMPLEMENTING_COORDINATOR_ROLE,
      message: input.message,
    },
    sessions,
  );
  await clearWorkQueueFields(input.issueId);
}
