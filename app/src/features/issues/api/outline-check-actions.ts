import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { CommitSyncCheck } from "@server/schemas";
import { request } from "@/lib/api/client";
import { issuesKeys } from "./keys";

export type StoryOutlineCheckRecovery = "retry" | "dismiss";

export type OutlineCheckRecoveryInput = {
  storyId: string;
  action: StoryOutlineCheckRecovery;
};

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Request failed";
}

/**
 * Re-run or dismiss a Story's failed commit-sync outline check, refreshing
 * both the Story and its Effort (whose lifecycle stage and pending draft
 * reflect the check).
 */
export function useOutlineCheckRecovery() {
  const qc = useQueryClient();
  return useMutation<CommitSyncCheck, Error, OutlineCheckRecoveryInput>({
    mutationFn: ({ storyId, action }) =>
      request<CommitSyncCheck>(
        `/api/issues/${encodeURIComponent(storyId)}/outline-check/${action}`,
        { method: "POST" },
      ),
    onError: (err) => toast.error(messageOf(err)),
    onSuccess: (check, { storyId, action }) => {
      qc.invalidateQueries({ queryKey: issuesKeys.detail(check.outline) });
      if (action === "dismiss") {
        qc.invalidateQueries({ queryKey: issuesKeys.comments(storyId) });
      } else {
        qc.invalidateQueries({ queryKey: issuesKeys.agentRuns(storyId) });
        qc.invalidateQueries({
          queryKey: issuesKeys.stageRuns(check.outline, "outline"),
        });
        qc.invalidateQueries({
          queryKey: issuesKeys.stageRuns(check.outline, "workRoot"),
        });
      }
    },
    onSettled: (_data, _err, { storyId }) => {
      qc.invalidateQueries({ queryKey: issuesKeys.list() });
      qc.invalidateQueries({ queryKey: issuesKeys.detail(storyId) });
    },
  });
}

/** Story-bound adapter over {@link useOutlineCheckRecovery}. */
export function useStoryOutlineCheckRecovery(storyId: string) {
  const recovery = useOutlineCheckRecovery();
  return {
    isPending: recovery.isPending,
    mutate: (action: StoryOutlineCheckRecovery) =>
      recovery.mutate({ storyId, action }),
    mutateAsync: (action: StoryOutlineCheckRecovery) =>
      recovery.mutateAsync({ storyId, action }),
  };
}
