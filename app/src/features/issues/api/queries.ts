import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { request } from "@/lib/api/client";
import type {
  ChannelSessionListItem,
  CommentsResponse,
  ConversationChannel,
  IssueChange,
  IssueDetail,
  IssuesResponse,
  OutlineBodyResponse,
  OutlineDiffResponse,
  ProjectWorktreesResponse,
} from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import type {
  CockpitEffortsResponse,
  ProjectEffortsResponse,
} from "@server/services/cockpit-efforts";
import type { Attachment } from "@server/services/attachments";
import type { ProjectPrsResponse } from "@server/services/delivery";
import type { StoryCommitSync } from "@server/services/story-commit-sync";
import { ApiError } from "@/lib/api/errors";
import { attachmentsApiPath, ideaFilesApiPath } from "../lib/attachments";
import { storedClientIds, withOutboxComments } from "../lib/comment-outbox";
import {
  groupCommentThreads,
  type CommentThreadsResult,
} from "../lib/comment-threads";
import {
  useCommentOutboxStore,
  useIssueCommentOutbox,
} from "../store/use-comment-outbox-store";
import { PIPELINE_RUNS_TOPIC } from "@/features/pipeline/api/live";
import { subscribeTopic } from "@/lib/ws/transport";
import type { StageRunStage } from "../lib/stage-runs";
import { fetchIssueAgentRunEvents, fetchIssueAgentRuns } from "./agent-runs";
import { fetchStageRuns, type StageRunsResponse } from "./stage-runs";
import { loadChannelSessions } from "./channel-sessions-loader";
import { healthKeys, issuesKeys, type ArchivedListParam } from "./keys";

export {
  selectAnchoredThreads,
  type CommentThread,
} from "../lib/comment-threads";

export interface HealthResponse {
  bootId: string;
  startedAt: string;
  restartSupported: boolean;
  guest: boolean;
}

export function useHealthQuery(): UseQueryResult<HealthResponse, Error> {
  return useQuery({
    queryKey: healthKeys.current(),
    queryFn: () => request<HealthResponse>("/api/health"),
  });
}

type ReuseMountedReadOptions = {
  refetchOnMount?: boolean | "always";
};

/**
 * A later subscriber reuses a read that is already in flight or cached.
 * An edit still invalidates the query, and an active observer refetches.
 */
export const reuseMountedRead = {
  refetchOnMount: false,
} as const satisfies ReuseMountedReadOptions;

export type { ArchivedListParam };

export function issuesListPath(archived?: ArchivedListParam): string {
  if (!archived) return "/api/issues";
  return `/api/issues?${new URLSearchParams({ archived }).toString()}`;
}

export function useIssuesQuery(
  archived?: ArchivedListParam,
  options?: { enabled?: boolean },
): UseQueryResult<IssuesResponse, Error> {
  return useQuery({
    queryKey: issuesKeys.list(archived),
    queryFn: () => request<IssuesResponse>(issuesListPath(archived)),
    enabled: options?.enabled ?? true,
    ...reuseMountedRead,
  });
}

export function useCockpitEffortsQuery(): UseQueryResult<CockpitEffortsResponse, Error> {
  return useQuery({
    queryKey: issuesKeys.cockpitEfforts(),
    queryFn: () => request<CockpitEffortsResponse>("/api/cockpit/efforts"),
    ...reuseMountedRead,
  });
}

function projectEffortsPath(projectId: string, includeArchived: boolean): string {
  const base = `/api/projects/${encodeURIComponent(projectId)}/efforts`;
  if (!includeArchived) return base;
  return `${base}?${new URLSearchParams({ archived: "include" }).toString()}`;
}

async function readProjectEfforts(
  projectId: string,
  includeArchived: boolean,
): Promise<ProjectEffortsResponse> {
  const body = await request<ProjectEffortsResponse>(
    projectEffortsPath(projectId, includeArchived),
  );
  if (!Array.isArray(body?.efforts)) {
    throw new Error("project efforts response is missing efforts");
  }
  return body;
}

/**
 * Efforts on one Project. The archived read replaces the live list once it
 * arrives; until then the live list stays on screen.
 */
export function useProjectEffortsQuery(
  projectId: string,
  includeArchived: boolean,
): UseQueryResult<ProjectEffortsResponse, Error> {
  const live = useQuery({
    queryKey: issuesKeys.projectEfforts(projectId, false),
    queryFn: () => readProjectEfforts(projectId, false),
    enabled: Boolean(projectId),
    ...reuseMountedRead,
  });
  const flagged = useQuery({
    queryKey: issuesKeys.projectEfforts(projectId, true),
    queryFn: () => readProjectEfforts(projectId, true),
    enabled: includeArchived && Boolean(projectId),
    ...reuseMountedRead,
  });
  if (!includeArchived) return live;
  if (flagged.data || flagged.error) return flagged;
  return live;
}

/** Git worktree facts for a Project. May resolve after the issue list. */
export function useProjectWorktreesQuery(
  projectId: string,
  options?: { enabled?: boolean },
): UseQueryResult<ProjectWorktreesResponse, Error> {
  return useQuery({
    queryKey: issuesKeys.projectWorktrees(projectId),
    queryFn: () =>
      request<ProjectWorktreesResponse>(
        `/api/projects/${encodeURIComponent(projectId)}/worktrees`,
      ),
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    ...reuseMountedRead,
  });
}

export function useIssueDetailQuery(
  id: string,
  options: { enabled?: boolean } = {},
): UseQueryResult<IssueDetail | EffortDetail, Error> {
  return useQuery({
    queryKey: issuesKeys.detail(id),
    queryFn: () => request<IssueDetail | EffortDetail>(`/api/issues/${id}`),
    enabled: Boolean(id) && (options.enabled ?? true),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

export function useCommentsQuery(
  id: string,
  options: ReuseMountedReadOptions = {},
): UseQueryResult<CommentsResponse, Error> {
  return useQuery({
    queryKey: issuesKeys.comments(id),
    queryFn: () => request<CommentsResponse>(`/api/issues/${id}/comments`),
    enabled: Boolean(id),
    ...options,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

/** Stored threads plus comments this browser posted that the list does not carry yet. */
export function useCommentThreads(
  issueId: string,
  options: ReuseMountedReadOptions = {},
): CommentThreadsResult {
  const { data } = useCommentsQuery(issueId, options);
  const outbox = useIssueCommentOutbox(issueId);
  const messages = data?.messages;
  useEffect(() => {
    if (!messages) return;
    useCommentOutboxStore
      .getState()
      .reconcile(issueId, storedClientIds(messages));
  }, [issueId, messages]);
  const threads = useMemo(
    () =>
      groupCommentThreads(
        withOutboxComments(messages ?? [], outbox),
        data?.threads ?? [],
      ),
    [messages, outbox, data?.threads],
  );
  return {
    threads,
    problems: data?.problems ?? [],
    loaded: data !== undefined,
  };
}

/** Diff and review panels reuse the comments read the page already started. */
export function useReuseCommentThreads(issueId: string): CommentThreadsResult {
  return useCommentThreads(issueId, reuseMountedRead);
}

export function useIssueAgentRunsQuery(
  issueId: string,
): UseQueryResult<Awaited<ReturnType<typeof fetchIssueAgentRuns>>, Error> {
  return useQuery({
    queryKey: issuesKeys.agentRuns(issueId),
    queryFn: () => fetchIssueAgentRuns(issueId),
    enabled: Boolean(issueId),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

export function useIssueAgentRunEventsQuery(
  issueId: string,
  delegationId: string,
  expanded: boolean,
): UseQueryResult<Awaited<ReturnType<typeof fetchIssueAgentRunEvents>>, Error> {
  return useQuery({
    queryKey: issuesKeys.agentRunEvents(issueId, delegationId),
    queryFn: () => fetchIssueAgentRunEvents(issueId, delegationId),
    enabled: Boolean(issueId) && Boolean(delegationId) && expanded,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

export function useAttachmentsQuery(
  id: string,
): UseQueryResult<Attachment[], Error> {
  return useQuery({
    queryKey: issuesKeys.attachments(id),
    queryFn: () => request<Attachment[]>(attachmentsApiPath(id)),
    enabled: Boolean(id),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

/** Idea files for an Effort. `enabled` stays false until the surface that shows them is open. */
export function useIdeaFilesQuery(
  id: string,
  enabled: boolean,
): UseQueryResult<Attachment[], Error> {
  return useQuery({
    queryKey: issuesKeys.ideaFiles(id),
    queryFn: () => request<Attachment[]>(ideaFilesApiPath(id)),
    enabled: Boolean(id) && enabled,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

/** Poll so closed-tab runs clear without an open SSE subscription. */
export const CHANNEL_SESSIONS_REFETCH_INTERVAL_MS = 15_000;

/** Poll while a new launch is waiting for its session to appear on the channel. */
const LAUNCH_SESSION_POLL_MS = 1_000;

export function useChannelSessionsQuery(
  issueId: string,
  channel: ConversationChannel,
  options?: { awaitingLaunchSession?: boolean; enabled?: boolean },
): UseQueryResult<ChannelSessionListItem[], Error> {
  return useQuery({
    queryKey: issuesKeys.channelSessions(issueId, channel),
    queryFn: () => loadChannelSessions(issueId, channel),
    enabled:
      (options?.enabled ?? true) && Boolean(issueId) && Boolean(channel),
    refetchOnWindowFocus: true,
    refetchInterval: options?.awaitingLaunchSession
      ? LAUNCH_SESSION_POLL_MS
      : CHANNEL_SESSIONS_REFETCH_INTERVAL_MS,
  });
}

export interface ProjectSecretKeysResponse {
  keys: string[];
}

/** Secret key names for a Project. The response never includes values. */
export function useProjectSecretKeys(
  projectId: string,
): UseQueryResult<ProjectSecretKeysResponse, Error> {
  return useQuery({
    queryKey: issuesKeys.projectSecrets(projectId),
    queryFn: () =>
      request<ProjectSecretKeysResponse>(
        `/api/projects/${encodeURIComponent(projectId)}/secrets`,
      ),
    enabled: Boolean(projectId),
  });
}

/**
 * Cached PR facts for a Project. The first observer loads the cache.
 * Later refetches come from a finished sync pass, not from remounting.
 */
export function useProjectPullRequestsQuery(
  projectId: string,
): UseQueryResult<ProjectPrsResponse, Error> {
  return useQuery({
    queryKey: issuesKeys.projectPullRequests(projectId),
    queryFn: () =>
      request<ProjectPrsResponse>(`/api/projects/${projectId}/prs`),
    enabled: Boolean(projectId),
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useIssueChangeQuery(
  issueId: string,
): UseQueryResult<IssueChange, Error> {
  return useQuery({
    queryKey: issuesKeys.change(issueId),
    queryFn: () => request<IssueChange>(`/api/issues/${issueId}/change`),
    enabled: Boolean(issueId),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500) &&
      count < 2,
  });
}

/** Commits land outside the tracker, so this also refetches on window focus. */
export function useStoryCommitSyncQuery(
  storyId: string,
  enabled: boolean,
): UseQueryResult<StoryCommitSync, Error> {
  return useQuery({
    queryKey: issuesKeys.commitSync(storyId),
    queryFn: () =>
      request<StoryCommitSync>(
        `/api/issues/${encodeURIComponent(storyId)}/commit-sync`,
      ),
    enabled: enabled && Boolean(storyId),
    refetchOnWindowFocus: true,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500) &&
      count < 2,
  });
}

export function issueChangeFileUrl(
  issueId: string,
  sha: string,
  path: string,
): string {
  const params = new URLSearchParams({ path, sha });
  return `/api/issues/${encodeURIComponent(issueId)}/change/file?${params}`;
}

export async function fetchIssueChangeFile(
  issueId: string,
  sha: string,
  path: string,
): Promise<string> {
  const { contents } = await request<{ contents: string }>(
    issueChangeFileUrl(issueId, sha, path),
  );
  return contents;
}

export function useOutlineBodyQuery(
  id: string,
  version: number,
  enabled = true,
): UseQueryResult<OutlineBodyResponse, Error> {
  return useQuery({
    queryKey: issuesKeys.outlineBody(id, version),
    queryFn: () =>
      request<OutlineBodyResponse>(
        `/api/issues/${encodeURIComponent(id)}/outline/body?${new URLSearchParams({ version: String(version) })}`,
      ),
    enabled: enabled && Boolean(id) && version >= 1,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500) &&
      count < 2,
  });
}

export function useOutlineDiffQuery(
  id: string,
  from: number,
  to: number,
  enabled = true,
): UseQueryResult<OutlineDiffResponse, Error> {
  return useQuery({
    queryKey: issuesKeys.outlineDiff(id, from, to),
    queryFn: () =>
      request<OutlineDiffResponse>(
        `/api/issues/${encodeURIComponent(id)}/outline/diff?${new URLSearchParams({ from: String(from), to: String(to) })}`,
      ),
    enabled: enabled && Boolean(id) && from >= 1 && to >= 1,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500) &&
      count < 2,
  });
}

/** Stage rows, loaded once the Runs section is open, and refreshed when a run starts or finishes. */
export function useStageRunsQuery(
  effortId: string,
  stage: StageRunStage,
  enabled: boolean,
): UseQueryResult<StageRunsResponse, Error> {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return subscribeTopic(PIPELINE_RUNS_TOPIC, () => {
      void qc.invalidateQueries({ queryKey: issuesKeys.stageRuns(effortId, stage) });
    });
  }, [qc, effortId, stage, enabled]);
  return useQuery({
    queryKey: issuesKeys.stageRuns(effortId, stage),
    queryFn: () => fetchStageRuns(effortId, stage),
    enabled: enabled && Boolean(effortId),
  });
}

export function useIssueChangeFileQuery(
  issueId: string | undefined,
  sha: string | undefined,
  path: string | undefined,
): UseQueryResult<string, Error> {
  return useQuery({
    queryKey: issuesKeys.changeFile(issueId ?? "", sha ?? "", path ?? ""),
    queryFn: () => fetchIssueChangeFile(issueId!, sha!, path!),
    enabled: Boolean(issueId && sha && path),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500) &&
      count < 2,
    staleTime: 60_000,
  });
}
