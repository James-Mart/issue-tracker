import type { StageId } from "./effort-lifecycle";
import { STAGE_PARAM } from "./effort-stage";
import { STAGE_RUN_PARAM, type StageRunStage } from "./stage-runs";

export const ISSUE_LINK_PREFIX = "issue:";

export function issuePath(projectId: string, id: string): string {
  return `/projects/${projectId}/issues/${id}`;
}

export function projectPath(projectId: string): string {
  return issuePath(projectId, projectId);
}

/** Hash target for the Project settings Secrets card. */
export const PROJECT_SECRETS_CARD_ID = "secrets";

export function projectSecretsCardPath(projectId: string): string {
  return `${projectPath(projectId)}?tab=overview#${PROJECT_SECRETS_CARD_ID}`;
}

/** The Effort page opened on one stage tab. */
export function effortStagePath(projectId: string, effortId: string, stage: StageId): string {
  return `${issuePath(projectId, effortId)}?stage=${stage}`;
}

/** The Effort stage with one run expanded. */
export function effortStageRunPath(
  projectId: string,
  effortId: string,
  stage: StageRunStage,
  conversationId: string,
): string {
  const params = new URLSearchParams();
  params.set(STAGE_PARAM, stage);
  params.set(STAGE_RUN_PARAM, conversationId);
  return `${issuePath(projectId, effortId)}?${params}`;
}

export function issueChannelPath(
  projectId: string,
  id: string,
  channel: string,
): string {
  return `${issuePath(projectId, id)}?tab=${encodeURIComponent(channel)}`;
}

export function parseIssueLink(href: string | undefined): string | null {
  if (!href || !href.startsWith(ISSUE_LINK_PREFIX)) return null;
  return href.slice(ISSUE_LINK_PREFIX.length);
}

export function linkNotFoundMessage(id: string): string {
  return `Link not found: ${id}`;
}
