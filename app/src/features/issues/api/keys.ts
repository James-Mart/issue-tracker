export type ArchivedListParam = "include" | "only";

export const issuesKeys = {
  all: ["issues"] as const,
  list: (archived?: ArchivedListParam) =>
    archived
      ? ([...issuesKeys.all, "list", archived] as const)
      : ([...issuesKeys.all, "list"] as const),
  /** Invalidated with the issue list: activity follows the same store writes. */
  cockpitEfforts: () => [...issuesKeys.list(), "cockpit-efforts"] as const,
  /** Invalidated with the issue list, including the archived=include read. */
  projectEfforts: (projectId: string, includeArchived: boolean) =>
    [
      ...issuesKeys.list(includeArchived ? "include" : undefined),
      "project-efforts",
      projectId,
    ] as const,
  detail: (id: string) => [...issuesKeys.all, "detail", id] as const,
  /** Every issue detail query. `resolvedModel` refreshes these together. */
  details: () => [...issuesKeys.all, "detail"] as const,
  /** Invalidated with the issue list, so a Task write under the Story refreshes it. */
  commitSync: (storyId: string) =>
    [...issuesKeys.list(), "commit-sync", storyId] as const,
  comments: (id: string) => [...issuesKeys.all, "comments", id] as const,
  agentRuns: (issueId: string) =>
    [...issuesKeys.all, "agentRuns", issueId] as const,
  stageRuns: (effortId: string, stage: string) =>
    [...issuesKeys.all, "stageRuns", effortId, stage] as const,
  agentRunEvents: (issueId: string, delegationId: string) =>
    [...issuesKeys.all, "agentRunEvents", issueId, delegationId] as const,
  attachments: (id: string) =>
    [...issuesKeys.all, "attachments", id] as const,
  ideaFiles: (id: string) => [...issuesKeys.all, "ideaFiles", id] as const,
  validation: (id: string) =>
    [...issuesKeys.all, "validation", id] as const,
  channelSessions: (issueId: string, channel: string) =>
    [...issuesKeys.all, "channelSessions", issueId, channel] as const,
  projectPullRequests: (projectId: string) =>
    [...issuesKeys.all, "projectPullRequests", projectId] as const,
  projectWorktrees: (projectId: string) =>
    [...issuesKeys.all, "projectWorktrees", projectId] as const,
  projectWorktreesAll: () =>
    [...issuesKeys.all, "projectWorktrees"] as const,
  projectSecrets: (projectId: string) =>
    [...issuesKeys.all, "projectSecrets", projectId] as const,
  change: (issueId: string) => [...issuesKeys.all, "change", issueId] as const,
  changeFile: (issueId: string, sha: string, path: string) =>
    [...issuesKeys.change(issueId), "file", sha, path] as const,
  outlineBody: (issueId: string, version: number) =>
    [...issuesKeys.all, "outlineBody", issueId, version] as const,
  outlineDiff: (issueId: string, from: number, to: number) =>
    [...issuesKeys.all, "outlineDiff", issueId, from, to] as const,
  outlineMockups: (outlineId: string) =>
    [...issuesKeys.all, "outlineMockups", outlineId] as const,
};

export const healthKeys = {
  current: () => ["health"] as const,
};
