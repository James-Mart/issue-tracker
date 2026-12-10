import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { RetainedWorktree } from "@server/services/deletion";
import type {
  NewRootShaping,
  PlacementRequest,
} from "@server/services/effort-placement-session";
import { request } from "@/lib/api/client";
import { issuesKeys } from "./keys";

type EffortPlacement = PlacementRequest & { rootId: string };
type DeriveResponse = { id: string; retainedWorktrees: RetainedWorktree[] };

/** Error toast and refetches shared by mutations on an Effort's decomposition channel. */
export function decompositionMutationHandlers(qc: QueryClient, effortId: string) {
  return {
    onError: (err: unknown) =>
      toast.error(err instanceof Error ? err.message : "Request failed"),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: issuesKeys.list() });
      void qc.invalidateQueries({ queryKey: issuesKeys.detail(effortId) });
      void qc.invalidateQueries({
        queryKey: issuesKeys.channelSessions(effortId, "decomposition"),
      });
    },
  };
}

function rootPath(effortId: string, rootId: string, action: string): string {
  return `/api/issues/${encodeURIComponent(effortId)}/roots/${encodeURIComponent(rootId)}/${action}`;
}

/**
 * Start Update, Reconcile only, Polish only, or Redecompose on an Effort's
 * work, with the shaping choices the action takes.
 * The route answers `{ sessionId }`; the decomposition channel lists the run.
 */
export function usePlaceEffortWork(effortId: string) {
  const qc = useQueryClient();
  return useMutation<{ sessionId: string }, Error, EffortPlacement>({
    mutationFn: ({ rootId, action, ...shaping }) =>
      request<{ sessionId: string }>(rootPath(effortId, rootId, action), {
        method: "POST",
        body: shaping,
      }),
    ...decompositionMutationHandlers(qc, effortId),
  });
}

/**
 * Derive a work root from `rootId`, the Effort's active work root, and start
 * the decomposer shaping it. The route answers `{ id, retainedWorktrees }`:
 * the derived work root and the source worktrees left on disk.
 */
export function useDeriveWorkRoot(effortId: string) {
  const qc = useQueryClient();
  return useMutation<DeriveResponse, Error, NewRootShaping & { rootId: string }>({
    mutationFn: ({ rootId, ...shaping }) =>
      request<DeriveResponse>(rootPath(effortId, rootId, "derive"), {
        method: "POST",
        body: shaping,
      }),
    ...decompositionMutationHandlers(qc, effortId),
  });
}

/**
 * Start the describer that writes an Effort's outline version 1 from its work.
 * The route answers `{ sessionId }`; the decomposition channel lists the run.
 */
export function useStartDescriber(effortId: string) {
  const qc = useQueryClient();
  return useMutation<{ sessionId: string }, Error, void>({
    mutationFn: () =>
      request<{ sessionId: string }>(
        `/api/issues/${encodeURIComponent(effortId)}/outline/describe`,
        { method: "POST", body: {} },
      ),
    ...decompositionMutationHandlers(qc, effortId),
  });
}
