import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { CommitSyncCheck } from "@server/schemas";
import { request } from "@/lib/api/client";
import { issuesKeys } from "./keys";

export type StoryOutlineCheckRecovery = "retry" | "dismiss";

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Request failed";
}

/**
 * Re-run or dismiss the Story's failed commit-sync outline check.
 * Dismiss also refreshes the Effort, whose pending draft the action may drop.
 */
export function useStoryOutlineCheckRecovery(storyId: string) {
  const qc = useQueryClient();
  return useMutation<CommitSyncCheck, Error, StoryOutlineCheckRecovery>({
    mutationFn: (action) =>
      request<CommitSyncCheck>(
        `/api/issues/${encodeURIComponent(storyId)}/outline-check/${action}`,
        { method: "POST" },
      ),
    onError: (err) => toast.error(messageOf(err)),
    onSuccess: (check, action) => {
      if (action === "dismiss") {
        qc.invalidateQueries({ queryKey: issuesKeys.detail(check.outline) });
        qc.invalidateQueries({ queryKey: issuesKeys.comments(storyId) });
      } else {
        qc.invalidateQueries({ queryKey: issuesKeys.agentRuns(storyId) });
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: issuesKeys.list() });
      qc.invalidateQueries({ queryKey: issuesKeys.detail(storyId) });
    },
  });
}
