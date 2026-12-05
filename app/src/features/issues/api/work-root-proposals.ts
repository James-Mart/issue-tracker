import { useMutation, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/api/client";
import { decompositionMutationHandlers } from "./effort-placement";
import { issuesKeys } from "./keys";

/**
 * Discard every shape proposal on a work root, cancelling and archiving its
 * decomposer runs and archiving a decomposition-created work root.
 */
export function useDiscardProposals(effortId: string) {
  const qc = useQueryClient();
  const base = decompositionMutationHandlers(qc, effortId);
  return useMutation<{ archived: boolean }, Error, string>({
    mutationFn: (rootId) =>
      request<{ archived: boolean }>(
        `/api/issues/${encodeURIComponent(rootId)}/proposals/discard`,
        { method: "POST", body: {} },
      ),
    onError: base.onError,
    onSettled: (_data, _error, rootId) => {
      base.onSettled();
      void qc.invalidateQueries({ queryKey: issuesKeys.detail(rootId) });
      void qc.invalidateQueries({ queryKey: issuesKeys.stageRuns(effortId, "workRoot") });
    },
  });
}
