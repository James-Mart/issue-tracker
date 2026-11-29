import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { request } from "@/lib/api/client";
import type { EffortPlacementAction } from "../lib/placement-actions";
import { issuesKeys } from "./keys";

type EffortPlacement = { rootId: string; action: EffortPlacementAction };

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
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "Request failed"),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: issuesKeys.list() });
      void qc.invalidateQueries({ queryKey: issuesKeys.detail(effortId) });
      void qc.invalidateQueries({
        queryKey: issuesKeys.channelSessions(effortId, "decomposition"),
      });
    },
  });
}
