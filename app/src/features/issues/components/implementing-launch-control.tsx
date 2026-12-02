import { ListEnd, Loader2, Play } from "lucide-react";
import type { ChannelSessionListItem, IssueRecord } from "@server/schemas";
import { ShellState } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { useSendConversationMessage } from "@/features/agents/api/mutations";
import { useMemo } from "react";
import { ApiError } from "@/lib/api/errors";
import { useEnqueueWorkRoot } from "../api/mutations";
import { useChannelSessionsQuery } from "../api/queries";
import { useIssuesWithArchived } from "../hooks/use-issues-with-archived";
import { currentChannelSession } from "../api/channel-sessions";
import { useCockpitLaunchStore } from "../store/use-cockpit-launch-store";
import {
  implementingLaunchCopy,
  implementingResumePrompt,
  type ImplementingWorkRoot,
} from "@server/services/implementing-launch";
import { issuesById } from "../lib/build-tree";
import { isWorkRootFinished, workRootPlanIsFinal } from "../lib/derived";
import {
  resolveImplementingOverviewWorkLoop,
  type WorkRootLaunchFactsForOverview,
} from "../lib/overview-implementing-work-loop";
import { formatRelativeUpdatedAt } from "../lib/format-relative-updated-at";
import type { OverviewWorkLoopAction } from "../lib/overview-work-loop-action";

type ImplementingWorkRootRecord = Extract<IssueRecord, { kind: "root" }>;

export function enqueueFault(err: Error): { status?: number; errorMessage: string } {
  return {
    status: err instanceof ApiError ? err.status : undefined,
    errorMessage: err.message,
  };
}

export function QueueWorkButton({
  issue,
  optimistic,
  testId,
}: {
  issue: ImplementingWorkRootRecord;
  optimistic?: boolean;
  testId: string;
}) {
  const failLaunch = useCockpitLaunchStore((s) => s.failLaunch);
  const beginLaunch = useCockpitLaunchStore((s) => s.beginLaunch);
  const ackLaunch = useCockpitLaunchStore((s) => s.ackLaunch);
  const abandonLaunch = useCockpitLaunchStore((s) => s.abandonLaunch);
  const pending = useCockpitLaunchStore((s) => s.pending);
  const enqueue = useEnqueueWorkRoot(issue.id, {
    onError: (err) => {
      if (!optimistic) return;
      failLaunch(issue.id, "work", enqueueFault(err));
    },
    onSuccess: (root) => {
      if (!optimistic) return;
      // A queued root did not start a session, so drop the optimistic starting state.
      if ("workQueuedAt" in root && root.workQueuedAt) {
        abandonLaunch(issue.id);
        return;
      }
      ackLaunch(issue.id, "work");
    },
  });
  const launching = Boolean(optimistic) && pending?.issueId === issue.id;
  const busy = enqueue.isPending || launching;

  const queue = () => {
    if (busy) return;
    if (optimistic) beginLaunch(issue.id, "work");
    enqueue.mutate();
  };

  const queueLabel = busy ? "Queuing" : "Queue";

  return (
    <Button
      type="button"
      variant="default"
      size="icon-sm"
      title={queueLabel}
      aria-label={queueLabel}
      aria-busy={busy || undefined}
      data-testid={busy ? `${testId}-pending` : testId}
      disabled={busy}
      onClick={queue}
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
      ) : (
        <ListEnd className="h-3.5 w-3.5" />
      )}
    </Button>
  );
}

export function ResumeWorkLoopIconButton({
  issue,
  resumeSession,
  testId,
}: {
  issue: ImplementingWorkRoot;
  resumeSession: ChannelSessionListItem;
  testId: string;
}) {
  const sendMessage = useSendConversationMessage();
  const failLaunch = useCockpitLaunchStore((s) => s.failLaunch);
  const beginLaunch = useCockpitLaunchStore((s) => s.beginLaunch);
  const ackLaunch = useCockpitLaunchStore((s) => s.ackLaunch);
  const pending = useCockpitLaunchStore((s) => s.pending);
  const launching = pending?.issueId === issue.id;
  const resumePending = sendMessage.isPending || launching;
  const sessionRef = `${resumeSession.id} · ${resumeSession.title} · ${formatRelativeUpdatedAt(resumeSession.updatedAt)}`;
  const idleLabel = `Resume work loop — ${sessionRef}`;
  const busyLabel = "Resuming work loop…";
  const resumeAccessibilityLabel = resumePending ? busyLabel : idleLabel;

  const resumeWorkLoop = () => {
    if (sendMessage.isPending || launching) return;
    beginLaunch(issue.id, "work", { resumeSession });
    sendMessage.mutate(
      {
        id: resumeSession.id,
        body: { prompt: implementingResumePrompt() },
      },
      {
        onSuccess: () => {
          ackLaunch(issue.id, "work", {
            id: resumeSession.id,
            title: resumeSession.title,
            model: resumeSession.model,
          });
        },
        onError: (err) => {
          failLaunch(issue.id, "work", enqueueFault(err));
        },
      },
    );
  };

  return (
    <Button
      type="button"
      variant="default"
      size="icon-sm"
      title={resumeAccessibilityLabel}
      aria-label={resumeAccessibilityLabel}
      aria-busy={resumePending || undefined}
      data-testid={resumePending ? `${testId}-pending` : testId}
      disabled={resumePending}
      onClick={resumeWorkLoop}
    >
      {resumePending ? (
        <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
      ) : (
        <Play className="h-3.5 w-3.5" />
      )}
    </Button>
  );
}

export function useWorkRootLaunchFacts(issueId: string): WorkRootLaunchFactsForOverview {
  const { data: list } = useIssuesWithArchived(true);
  const { data: sessions, isLoading: sessionsLoading } = useChannelSessionsQuery(
    issueId,
    "implementing",
  );
  return useMemo(() => {
    const issues = list?.issues ?? [];
    const byId = issuesById(issues);
    const found = byId.get(issueId);
    const record = found?.kind === "root" ? found : undefined;
    const derived = list?.derived ?? {};
    const currentSession = currentChannelSession(sessions ?? []);
    const finished = record
      ? isWorkRootFinished(record, issues, derived)
      : false;
    const holdsSlot =
      record !== undefined &&
      !record.archived &&
      !finished &&
      currentSession !== undefined;
    const queued = Boolean(record?.workQueuedAt);
    const parked = Boolean(record?.workParkedAt);
    return {
      list,
      record,
      sessionsLoading,
      currentSession,
      finished,
      holdsSlot,
      queued,
      parked,
      liveRun: derived[issueId]?.liveRun ?? false,
    };
  }, [issueId, list, sessions]);
}

export function useImplementingOverviewWorkLoop(
  issue: ImplementingWorkRoot,
): {
  sessionsLoading: boolean;
  workLoopAction: OverviewWorkLoopAction;
} {
  const facts = useWorkRootLaunchFacts(issue.id);
  const workLoopAction = useMemo(
    (): OverviewWorkLoopAction =>
      resolveImplementingOverviewWorkLoop(issue, facts),
    [facts, issue],
  );
  return { sessionsLoading: facts.sessionsLoading, workLoopAction };
}

/** Icon-only queue control for a Ready cockpit row. */
export function ImplementingFlowRowLaunch({
  issue,
}: {
  issue: ImplementingWorkRootRecord;
}) {
  return (
    <QueueWorkButton issue={issue} optimistic testId="flow-row-queue" />
  );
}

function queueControlHidden(
  facts: WorkRootLaunchFactsForOverview,
  issue: ImplementingWorkRoot,
): boolean {
  // The issues query is the live root. The prop covers the paint before it loads.
  const root = facts.record ?? issue;
  return (
    facts.sessionsLoading ||
    facts.finished ||
    Boolean(root.workQueuedAt) ||
    facts.holdsSlot ||
    Boolean(root.archived) ||
    // Enqueue refuses a root whose plan is not final.
    !workRootPlanIsFinal(root)
  );
}

/** Empty-state queue control for a work root. */
export function ImplementingChannelEmptyState({
  issue,
}: {
  issue: ImplementingWorkRoot;
}) {
  const facts = useWorkRootLaunchFacts(issue.id);
  const copy = implementingLaunchCopy();
  const root = facts.record ?? issue;
  const planFinal = workRootPlanIsFinal(root);
  const queued = Boolean(root.workQueuedAt);
  const canQueue = !queueControlHidden(facts, issue);

  return (
    <ShellState
      className="border-0 bg-transparent px-4 py-8 shadow-none"
      eyebrow="Implementing"
      title={
        queued
          ? "Waiting in the queue."
          : planFinal
            ? copy.title
            : "Plan is not final."
      }
      detail={
        queued
          ? "It starts when it is next and a slot is free."
          : planFinal
            ? copy.detail
            : "Release the plan before this work can join the queue."
      }
      action={
        canQueue ? (
          <QueueWorkButton
            issue={issue}
            optimistic
            testId="implementing-queue"
          />
        ) : undefined
      }
    />
  );
}

/**
 * Header queue control once sessions exist but the root is not in the queue
 * and does not hold a slot. A slot-holder is messaged on its coordinator.
 */
export function ImplementingNewRunControl({
  issue,
}: {
  issue: ImplementingWorkRoot;
}) {
  const facts = useWorkRootLaunchFacts(issue.id);
  if (queueControlHidden(facts, issue)) return null;
  return (
    <QueueWorkButton issue={issue} optimistic testId="implementing-queue" />
  );
}
