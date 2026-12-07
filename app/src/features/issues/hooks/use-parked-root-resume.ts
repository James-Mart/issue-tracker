import type { ConversationChannel, IssuesResponse } from "@server/schemas";
import { useResumeParkedWorkRoot } from "../api/mutations";
import { useIssuesQuery } from "../api/queries";
import { isWorkRootSuperseded } from "../lib/derived";

export type ParkedRootResume = {
  pending: boolean;
  resume(note: string, onSuccess: () => void): void;
};

/**
 * For an implementing session on a parked work root: resume that root through
 * the queue with a note for its next coordinator. Undefined for any other
 * session. Pass `issues` with `queryManaged: true` when the caller already
 * subscribes to `useIssuesQuery`.
 */
export function useParkedRootResume(
  issueId: string | undefined,
  channel: ConversationChannel | undefined,
  options?: { issues?: IssuesResponse; queryManaged?: boolean },
): ParkedRootResume | undefined {
  const { data: queried } = useIssuesQuery(undefined, {
    enabled:
      !options?.queryManaged &&
      channel === "implementing" &&
      issueId !== undefined,
  });
  const data = options?.queryManaged ? options.issues : queried;
  const resume = useResumeParkedWorkRoot(issueId ?? "");
  if (channel !== "implementing" || issueId === undefined) return undefined;
  const root = data?.issues.find((issue) => issue.id === issueId);
  if (root?.kind !== "root" || !root.workParkedAt) return undefined;
  if (isWorkRootSuperseded(data?.derived[issueId])) return undefined;
  return {
    pending: resume.isPending,
    resume: (note, onSuccess) => resume.mutate({ note }, { onSuccess }),
  };
}
