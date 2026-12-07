import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { DecomposerSlot } from "@server/decomposer-slots";
import type { ProposalSlotStackView } from "@server/services/work-root-proposals";
import {
  sendConversationMessage,
  type SendConversationMessageResult,
} from "@/features/agents/api/client";
import { request } from "@/lib/api/client";
import { CONTINUE_RUN_PROMPT } from "../lib/effort-stage";
import { patchChannelSessionActiveRunInCache } from "../lib/retire-channel-live-session";
import { decompositionMutationHandlers } from "./effort-placement";
import { issuesKeys } from "./keys";

const SHAPING_POLL_MS = 3_000;
const PROPOSALS_SEGMENT = "proposals";
const DETAIL_PREFIX = issuesKeys.details();

/** Under the work root's detail key, so a write under that work root refreshes it. */
const proposalsKey = (rootId: string) =>
  [...issuesKeys.detail(rootId), PROPOSALS_SEGMENT] as const;

/** True for any work root's proposals query key; used to refresh slots on run events. */
export function isWorkRootProposalsQueryKey(queryKey: readonly unknown[]): boolean {
  return (
    queryKey.length === DETAIL_PREFIX.length + 2 &&
    DETAIL_PREFIX.every((segment, index) => queryKey[index] === segment) &&
    typeof queryKey[DETAIL_PREFIX.length] === "string" &&
    queryKey[DETAIL_PREFIX.length + 1] === PROPOSALS_SEGMENT
  );
}

/**
 * True while a proposal slot's decomposer is still running: either `shaping`
 * (including when its conversation metadata is unavailable) or carrying live
 * run info (such as an in-flight Refine turn on a ready slot).
 */
export function isProposalSlotLive(slot: ProposalSlotStackView | undefined): boolean {
  return slot !== undefined && (slot.state === "shaping" || slot.running !== undefined);
}

/** Approve's, Discard's, and Retry's error toast, and refetches once any settles on a work root. */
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

/**
 * Every proposal slot of a work root, each ready one with the Story stack it
 * would leave. Polls while any slot's decomposer is still running so live
 * activity and completion stay current.
 */
export function useWorkRootProposalsQuery(rootId: string) {
  return useQuery({
    queryKey: proposalsKey(rootId),
    queryFn: () =>
      request<{ slots: ProposalSlotStackView[] }>(
        `/api/issues/${encodeURIComponent(rootId)}/proposals`,
      ),
    refetchInterval: (query) =>
      query.state.data?.slots.some(isProposalSlotLive) ? SHAPING_POLL_MS : false,
  });
}

/** Continue a failed proposal slot's decomposer conversation. */
export function useRetryProposalSlot(effortId: string, rootId: string) {
  const qc = useQueryClient();
  const handlers = proposalMutationHandlers(qc, effortId);
  return useMutation<SendConversationMessageResult, Error, string>({
    mutationFn: (conversationId) =>
      sendConversationMessage(conversationId, { prompt: CONTINUE_RUN_PROMPT }),
    onError: handlers.onError,
    onSuccess: (result, conversationId) => {
      if (result.runId) {
        patchChannelSessionActiveRunInCache(qc, conversationId, true);
      }
    },
    onSettled: () => handlers.settle(rootId),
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
