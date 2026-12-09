import type { ProjectWorktreesResponse } from "../schemas.js";
import { loadProjectWorktrees } from "./derive-worktree.js";

const inflight = new Map<string, Promise<ProjectWorktreesResponse>>();

/**
 * Worktree state for every Story in `projectId`, reading git facts through
 * each workspace's cache. Concurrent callers share one in-flight computation.
 */
export function projectWorktrees(
  projectId: string,
): Promise<ProjectWorktreesResponse> {
  const existing = inflight.get(projectId);
  if (existing) return existing;
  const pending = loadProjectWorktrees(projectId).finally(() => {
    if (inflight.get(projectId) === pending) inflight.delete(projectId);
  });
  inflight.set(projectId, pending);
  return pending;
}
