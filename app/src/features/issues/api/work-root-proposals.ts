import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { DecomposerSlot } from "@server/decomposer-slots";
import type { ProposalSlotStackView } from "@server/services/work-root-proposals";
import { request } from "@/lib/api/client";
import { decompositionMutationHandlers } from "./effort-placement";
import { issuesKeys } from "./keys";

/** Under the work root's detail key, so a write under that work root refreshes it. */
const proposalsKey = (rootId: string) => [...issuesKeys.detail(rootId), "proposals"] as const;

/** Approve's and Discard's error toast, and the refetches once either settles on a work root. */
function proposalMutationHandlers(qc: QueryClient, effortId: string) {
  const base = decompositionMutationHandlers(qc, effortId);
  return {
    onError: base.onError,
    settle: (rootId: string) => {
      base.onSettled();
      void qc.invalidateQueries({ queryKey: issuesKeys.detail(rootId) });
      void qc.invalidateQueries({ queryKey: issuesKeys.stageRuns(effortId, "workRoot") });
    },
  };
}

/** Every proposal slot of a work root, each ready one with the Story stack it would leave. */
export function useWorkRootProposalsQuery(rootId: string) {
  return useQuery({
    queryKey: proposalsKey(rootId),
    queryFn: () =>
      request<{ slots: ProposalSlotStackView[] }>(
        `/api/issues/${encodeURIComponent(rootId)}/proposals`,
      ),
  });
}

/**
 * Approve a work root's ready proposal in `slot`: create its Stories and send
 * that slot's decomposer its fill turn.
 */
export function useApproveProposal(effortId: string, rootId: string) {
  const handlers = proposalMutationHandlers(useQueryClient(), effortId);
  return useMutation<{ id: string }, Error, DecomposerSlot>({
    mutationFn: (slot) =>
      request<{ id: string }>(`/api/issues/${encodeURIComponent(rootId)}/proposals/approve`, {
        method: "POST",
        body: { slot },
      }),
    onError: handlers.onError,
    onSettled: () => handlers.settle(rootId),
  });
}

/**
 * Discard every shape proposal on a work root, cancelling and archiving its
 * decomposer runs and archiving a decomposition-created work root.
 */
export function useDiscardProposals(effortId: string) {
  const handlers = proposalMutationHandlers(useQueryClient(), effortId);
  return useMutation<{ archived: boolean }, Error, string>({
    mutationFn: (rootId) =>
      request<{ archived: boolean }>(
        `/api/issues/${encodeURIComponent(rootId)}/proposals/discard`,
        { method: "POST", body: {} },
      ),
    onError: handlers.onError,
    onSettled: (_data, _error, rootId) => handlers.settle(rootId),
  });
}
