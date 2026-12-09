import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { IssueEvent } from "@server/schemas";
import {
  subscribeTopic,
  type TopicMessage,
} from "@/lib/ws/transport";
import { issuesKeys } from "../api/keys";
import { isWorkRootProposalsQueryKey } from "../api/work-root-proposals";

// Cascade writes (e.g. archived) emit one event per issue.json. Coalesce
// list refetches so a deep subtree does not slam the list query N times.
const LIST_INVALIDATE_DEBOUNCE_MS = 50;
// Each worktrees read shells out to git per Story, and most issue writes leave
// worktree state unchanged; refresh at most this often while writes keep coming.
const WORKTREES_INVALIDATE_INTERVAL_MS = 5_000;
const ISSUES_TOPIC = "issues";
const DISCRIMINATOR_TOPIC = "discriminator";

function parseEvent(data: unknown): IssueEvent | null {
  if (typeof data !== "object" || data === null) return null;
  const parsed = data as Partial<IssueEvent>;
  if (!parsed.id || !parsed.type) return null;
  const scope =
    parsed.scope === "comments"
      ? "comments"
      : parsed.scope === "attachments"
        ? "attachments"
        : parsed.scope === "validation"
          ? "validation"
          : parsed.scope === "planning-run"
            ? "planning-run"
            : "issue";
  return {
    type: parsed.type,
    id: parsed.id,
    scope,
  };
}

export function useIssueEvents(): void {
  const qc = useQueryClient();

  useEffect(() => {
    let listInvalidateTimer: ReturnType<typeof setTimeout> | null = null;
    let worktreesInvalidateTimer: ReturnType<typeof setTimeout> | null = null;
    let worktreesInvalidatedAt = -Infinity;
    let disposed = false;

    const resync = () => qc.invalidateQueries({ queryKey: issuesKeys.all });

    // `resolvedModel` is derived from the matrix, which does not rewrite
    // issue.json, so a discriminator frame has to refresh list and detail itself.
    const refreshResolvedModels = () => {
      qc.invalidateQueries({ queryKey: issuesKeys.list() });
      qc.invalidateQueries({ queryKey: issuesKeys.details() });
    };

    const scheduleWorktreesInvalidate = () => {
      if (worktreesInvalidateTimer) return;
      const sinceLast = Date.now() - worktreesInvalidatedAt;
      worktreesInvalidateTimer = setTimeout(
        () => {
          worktreesInvalidateTimer = null;
          worktreesInvalidatedAt = Date.now();
          if (!disposed) {
            qc.invalidateQueries({ queryKey: issuesKeys.projectWorktreesAll() });
          }
        },
        Math.max(LIST_INVALIDATE_DEBOUNCE_MS, WORKTREES_INVALIDATE_INTERVAL_MS - sinceLast),
      );
    };

    const scheduleListInvalidate = () => {
      if (listInvalidateTimer) clearTimeout(listInvalidateTimer);
      listInvalidateTimer = setTimeout(() => {
        listInvalidateTimer = null;
        if (!disposed) {
          qc.invalidateQueries({ queryKey: issuesKeys.list() });
        }
      }, LIST_INVALIDATE_DEBOUNCE_MS);
      scheduleWorktreesInvalidate();
    };

    const applyEvent = (event: IssueEvent) => {
      if (event.scope === "comments") {
        qc.invalidateQueries({ queryKey: issuesKeys.comments(event.id) });
        return;
      }
      if (event.scope === "attachments") {
        qc.invalidateQueries({ queryKey: issuesKeys.attachments(event.id) });
        return;
      }
      if (event.scope === "validation") {
        qc.invalidateQueries({ queryKey: issuesKeys.validation(event.id) });
        return;
      }
      if (event.scope === "planning-run") {
        scheduleListInvalidate();
        qc.invalidateQueries({ queryKey: issuesKeys.detail(event.id) });
        qc.invalidateQueries({ queryKey: issuesKeys.agentRuns(event.id) });
        // A question's researcher state is derived from its run.
        qc.invalidateQueries({ queryKey: issuesKeys.comments(event.id) });
        // Decomposer sessions live on the Effort, while open shape-gate proposals are keyed by work root.
        qc.invalidateQueries({
          predicate: (query) => isWorkRootProposalsQueryKey(query.queryKey),
        });
        return;
      }
      scheduleListInvalidate();
      if (event.type === "unlink-dir") {
        qc.removeQueries({ queryKey: issuesKeys.detail(event.id) });
        qc.removeQueries({ queryKey: issuesKeys.comments(event.id) });
        qc.removeQueries({ queryKey: issuesKeys.attachments(event.id) });
        qc.removeQueries({ queryKey: issuesKeys.validation(event.id) });
      } else {
        qc.invalidateQueries({ queryKey: issuesKeys.detail(event.id) });
      }
    };

    const onMessage = (message: TopicMessage) => {
      if (disposed) return;
      if (message.type === "reset") {
        resync();
        return;
      }
      const event = parseEvent(message.event);
      if (event) applyEvent(event);
    };

    const unsubscribe = subscribeTopic(ISSUES_TOPIC, onMessage);
    const unsubscribeDiscriminator = subscribeTopic(DISCRIMINATOR_TOPIC, () => {
      if (!disposed) refreshResolvedModels();
    });

    return () => {
      disposed = true;
      if (listInvalidateTimer) clearTimeout(listInvalidateTimer);
      if (worktreesInvalidateTimer) clearTimeout(worktreesInvalidateTimer);
      unsubscribe();
      unsubscribeDiscriminator();
    };
  }, [qc]);
}
