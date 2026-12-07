import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { IssueDetail, OpenPullRequestBody } from "@server/schemas";
import type { OpenedPullRequest } from "@server/services/open-story-pull-request";
import { request } from "@/lib/api/client";
import { issuesKeys } from "./keys";

export type OpenStoryPullRequestVariables = {
  id: string;
} & OpenPullRequestBody;

/**
 * Open a draft pull request for a Story without pushing. Callers surface
 * refusals inside the Open pull request dialog rather than via a toast.
 */
export function useOpenStoryPullRequest(projectId: string) {
  const qc = useQueryClient();
  return useMutation<OpenedPullRequest, Error, OpenStoryPullRequestVariables>({
    mutationFn: ({ id, description }) =>
      request<OpenedPullRequest>(
        `/api/issues/${encodeURIComponent(id)}/pull-request`,
        {
          method: "POST",
          body: { description },
        },
      ),
    onSuccess: (data, vars) => {
      qc.setQueryData<IssueDetail>(issuesKeys.detail(vars.id), (current) => {
        if (!current || current.kind !== "story") return current;
        return { ...current, prUrl: data.prUrl };
      });
      void qc.invalidateQueries({
        queryKey: issuesKeys.projectPullRequests(projectId),
      });
      void qc.invalidateQueries({ queryKey: issuesKeys.list() });
      // Opening a Story's PR also changes its parent Effort's derived lifecycle detail.
      void qc.invalidateQueries({ queryKey: issuesKeys.details() });
    },
  });
}
