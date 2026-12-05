import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PushStoryResult } from "@server/services/push-story";
import { reviewKeys } from "@/features/reviews/api/keys";
import { request } from "@/lib/api/client";
import { issuesKeys } from "./keys";

/**
 * Push a Story's local branch to `origin`. Callers render errors inline below
 * the push control rather than showing a toast.
 */
export function usePushStory(projectId: string) {
  const qc = useQueryClient();
  return useMutation<PushStoryResult, Error, string>({
    mutationFn: (storyId) =>
      request<PushStoryResult>(
        `/api/issues/${encodeURIComponent(storyId)}/push`,
        { method: "POST" },
      ),
    onSuccess: (_data, storyId) => {
      void qc.invalidateQueries({
        queryKey: issuesKeys.projectWorktrees(projectId),
      });
      void qc.invalidateQueries({
        queryKey: reviewKeys.commits(projectId, storyId),
      });
      void qc.invalidateQueries({
        queryKey: issuesKeys.projectPullRequests(projectId),
      });
    },
  });
}
