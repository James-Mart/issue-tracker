import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { refreshProjectPullRequestsLive } from "../api/pr-sync-live";

/** Poll while GitHub still reports unknown mergeability and a panel is open. */
export const UNKNOWN_MERGEABLE_REFETCH_MS = 3_000;

export function usePollUnknownMergeable(projectId: string, poll: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!poll) return;
    const id = window.setInterval(() => {
      void refreshProjectPullRequestsLive(qc, projectId);
    }, UNKNOWN_MERGEABLE_REFETCH_MS);
    return () => window.clearInterval(id);
  }, [poll, projectId, qc]);
}
