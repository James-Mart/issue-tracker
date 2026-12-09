import {
  outlineDescriberSessionMessage,
  outlinePlanningSessionModel,
  outlinePlanningSessionTitle,
} from "../../src/features/issues/lib/outline-planning-launch.js";
import { outlineManifestRoleId } from "../../src/features/issues/lib/outline-session-role.js";
import { outlineChannelForRole } from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { startIssueChannelSession } from "./conversations.js";
import { assertEmptyRequestBody } from "./empty-request-body.js";
import { effortArtifacts } from "./effort-artifacts.js";
import { readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";

/** Body of `POST /outline/describe` on an Effort. Any field is refused. */
export function assertEmptyDescribeBody(body: unknown): void {
  assertEmptyRequestBody(body, "invalid describe body");
}

/**
 * Start the describer on an Effort's decomposition channel. It writes outline
 * version 1 from the Effort's work roots and stamps their Stories and Tasks
 * as covering it. The Effort needs a work root and no outline; a busy
 * session on any of its outline channels is `409`.
 */
export async function startDescriber(
  effortId: string,
  sessions: ConversationMessageSessions,
): Promise<{ sessionId: string }> {
  const effort = readEffort(effortId);
  const artifacts = effortArtifacts(effort.id);
  if (artifacts.outline) {
    throw new IssueError("conflict", `effort "${effort.id}" already has an outline`);
  }
  if (!artifacts.work) {
    throw new IssueError("validation", `effort "${effort.id}" has no work root to describe`);
  }
  const meta = await startIssueChannelSession(
    {
      projectId: effort.partOf,
      title: outlinePlanningSessionTitle("describer", effort.title),
      model: outlinePlanningSessionModel(effort.stakeholder),
      issueId: effort.id,
      channel: outlineChannelForRole("describer"),
      role: outlineManifestRoleId("describer"),
      outlineRole: "describer",
      message: outlineDescriberSessionMessage(effort.id),
    },
    sessions,
  );
  return { sessionId: meta.id };
}
