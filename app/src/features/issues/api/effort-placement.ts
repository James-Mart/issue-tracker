import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { request } from "@/lib/api/client";
import type { EffortPlacementAction } from "../lib/placement-actions";
import { issuesKeys } from "./keys";

type EffortPlacement = { rootId: string; action: EffortPlacementAction };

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

/**
 * Start Update, Reconcile only, or Redecompose on an Effort's work.
 * The route answers `{ sessionId }`; the decomposition channel lists the run.
 */
export function usePlaceEffortWork(effortId: string) {
  const qc = useQueryClient();
  return useMutation<{ sessionId: string }, Error, EffortPlacement>({
    mutationFn: ({ rootId, action }) =>
      request<{ sessionId: string }>(
        `/api/issues/${encodeURIComponent(effortId)}/roots/${encodeURIComponent(rootId)}/${action}`,
        { method: "POST", body: {} },
      ),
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
