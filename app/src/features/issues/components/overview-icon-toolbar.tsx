import { type ReactNode, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { GitBranchPlus, GitCommitVertical, MessageSquarePlus } from "lucide-react";
import type { IssueDetail } from "@server/schemas";
import { Button } from "@/components/ui/button";
import type { ImplementingWorkRoot } from "@server/services/implementing-launch";
import type { StoryCommitSync } from "@server/services/story-commit-sync";
import { useSyncFromCommits, useUpdateFromMergeBase } from "../api/mutations";
import { useIssuesQuery, useStoryCommitSyncQuery } from "../api/queries";
import { issuesById } from "../lib/build-tree";
import { isStoryOnSupersededWorkRoot } from "../lib/derived";
import {
  outlineCheckBlockForRoot,
  type OutlineCheckBlock,
} from "../lib/outline-check-blocked";
import { useCreateFollowUpEffort } from "../lib/use-create-follow-up-effort";
import {
  followUpEffortTitle,
  hasOpenUpdateFromMergeBaseTask,
  storyAppendActions,
  syncFromCommitsLabel,
} from "../lib/story-append-actions";
import type { OverviewWorkLoopAction } from "../lib/overview-work-loop-action";
import { overviewQueueToolbarSkipped } from "../lib/overview-implementing-work-loop";
import { MergeBaseConfirmDialog } from "./merge-base-confirm-dialog";
import { ParkedResumeControl } from "./queue-park-control";
import {
  StackedStoryStartAction,
  stackedStoryStartVisible,
} from "./stacked-story-start-action";
import {
  QueueWorkButton,
  ResumeWorkLoopIconButton,
  useImplementingOverviewWorkLoop,
} from "./implementing-launch-control";

type StoryDetail = Extract<IssueDetail, { kind: "story" }>;

function OverviewActionsToolbarShell({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      data-testid="overview-icon-toolbar"
      role="toolbar"
      aria-label="Overview actions"
    >
      {children}
    </div>
  );
}

function OverviewQueueToolbarButtons({
  issue,
  sessionsLoading,
  workLoopAction,
  outlineCheckBlocked,
  assumeVisible,
}: {
  issue: ImplementingWorkRoot;
  sessionsLoading: boolean;
  workLoopAction: OverviewWorkLoopAction;
  outlineCheckBlocked?: OutlineCheckBlock;
  /** Parent already ensured sessions are loaded and the action is not hidden. */
  assumeVisible?: boolean;
}) {
  if (
    !assumeVisible &&
    overviewQueueToolbarSkipped(sessionsLoading, workLoopAction)
  ) {
    return null;
  }

  if (workLoopAction.action === "unpark") {
    return (
      <ParkedResumeControl
        issueId={issue.id}
        testId="overview-icon-toolbar-parked-resume"
        outlineCheckBlocked={outlineCheckBlocked}
      />
    );
  }

  if (workLoopAction.action === "queue") {
    return (
      <QueueWorkButton
        issue={issue}
        optimistic
        testId="overview-icon-toolbar-queue"
        outlineCheckBlocked={outlineCheckBlocked}
      />
    );
  }

  if (workLoopAction.action === "resume") {
    return (
      <ResumeWorkLoopIconButton
        issue={issue}
        resumeSession={workLoopAction.resumeSession}
        testId="overview-icon-toolbar-resume-work-loop"
        outlineCheckBlocked={outlineCheckBlocked}
      />
    );
  }

  return null;
}

function RootOverviewIconToolbar({ issue }: { issue: ImplementingWorkRoot }) {
  const { sessionsLoading, workLoopAction, outlineCheckBlocked } =
    useImplementingOverviewWorkLoop(issue);

  if (overviewQueueToolbarSkipped(sessionsLoading, workLoopAction)) {
    return null;
  }

  return (
    <OverviewActionsToolbarShell>
      <OverviewQueueToolbarButtons
        issue={issue}
        sessionsLoading={sessionsLoading}
        workLoopAction={workLoopAction}
        outlineCheckBlocked={outlineCheckBlocked}
        assumeVisible
      />
    </OverviewActionsToolbarShell>
  );
}

function SyncFromCommitsButton({
  sync,
  failed,
  pending,
  onSync,
}: {
  sync: StoryCommitSync | undefined;
  failed: boolean;
  pending: boolean;
  onSync: () => void;
}) {
  const label = syncFromCommitsLabel({ sync, failed, pending });
  return (
    <Button
      type="button"
      variant="default"
      size="icon-sm"
      title={label}
      aria-label={label}
      aria-busy={pending || undefined}
      data-testid={
        pending
          ? "overview-icon-toolbar-sync-from-commits-pending"
          : "overview-icon-toolbar-sync-from-commits"
      }
      disabled={pending || sync?.state !== "ready"}
      onClick={onSync}
    >
      <GitCommitVertical className="h-3.5 w-3.5" />
    </Button>
  );
}

function StoryOverviewIconToolbar({ issue }: { issue: StoryDetail }) {
  const { projectId = "" } = useParams();
  const { data } = useIssuesQuery();
  const { createFollowUpEffort, isPending: followUpPending } =
    useCreateFollowUpEffort(projectId);
  const updateFromMergeBase = useUpdateFromMergeBase(issue.id);
  const syncFromCommits = useSyncFromCommits(issue.id);

  const append = storyAppendActions({
    merged: issue.merged,
    locked: issue.locked,
    branchName: issue.branchName,
    hasOpenMergeBaseTask: hasOpenUpdateFromMergeBaseTask(
      data?.issues ?? [],
      issue.id,
    ),
  });
  const storyState = data?.derived[issue.id];
  const byId = useMemo(() => issuesById(data?.issues ?? []), [data?.issues]);
  const outlineCheckBlocked = outlineCheckBlockForRoot(
    issue.partOf,
    data?.derived,
    (id) => byId.get(id)?.title,
  );
  const superseded = isStoryOnSupersededWorkRoot(issue, data?.derived);
  const showStart = !superseded && stackedStoryStartVisible(storyState);
  const mergeBase = storyState?.mergeBase;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const showSyncFromCommits = Boolean(
    append.syncFromCommits && mergeBase && issue.worktreePath,
  );
  const commitSync = useStoryCommitSyncQuery(issue.id, showSyncFromCommits);

  const showToolbar =
    showStart ||
    append.addEffort ||
    append.updateFromMergeBase ||
    showSyncFromCommits;

  const addEffort = () => {
    if (!append.addEffort || followUpPending || !projectId) return;
    void createFollowUpEffort(followUpEffortTitle(issue.title));
  };

  const openMergeBaseConfirm = () => {
    if (
      updateFromMergeBase.isPending ||
      !issue.branchName ||
      !mergeBase
    ) {
      return;
    }
    setConfirmOpen(true);
  };

  const confirmMergeBase = () => {
    if (updateFromMergeBase.isPending) return;
    setConfirmOpen(false);
    updateFromMergeBase.mutate();
  };

  if (!showToolbar) {
    return null;
  }

  const addEffortButtonLabel = followUpPending
    ? "Adding effort…"
    : "Follow-up effort";
  const mergeBaseButtonLabel = updateFromMergeBase.isPending
    ? "Updating…"
    : "Update from merge base";

  return (
    <OverviewActionsToolbarShell>
      {showStart ? (
        <StackedStoryStartAction
          story={issue}
          state={storyState}
          testId="overview-icon-toolbar-start"
          queuedTestId="overview-icon-toolbar-start-queued"
          outlineCheckBlocked={outlineCheckBlocked}
        />
      ) : null}
      {append.addEffort ? (
        <Button
          type="button"
          variant="default"
          size="icon-sm"
          title={addEffortButtonLabel}
          aria-label={addEffortButtonLabel}
          aria-busy={followUpPending || undefined}
          data-testid={
            followUpPending
              ? "overview-icon-toolbar-add-effort-pending"
              : "overview-icon-toolbar-add-effort"
          }
          disabled={followUpPending}
          onClick={addEffort}
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
        </Button>
      ) : null}
      {append.updateFromMergeBase && issue.branchName && mergeBase ? (
        <>
          <Button
            type="button"
            variant="default"
            size="icon-sm"
            title={mergeBaseButtonLabel}
            aria-label={mergeBaseButtonLabel}
            aria-busy={updateFromMergeBase.isPending || undefined}
            data-testid={
              updateFromMergeBase.isPending
                ? "overview-icon-toolbar-update-merge-base-pending"
                : "overview-icon-toolbar-update-merge-base"
            }
            disabled={updateFromMergeBase.isPending}
            onClick={openMergeBaseConfirm}
          >
            <GitBranchPlus className="h-3.5 w-3.5" />
          </Button>
          <MergeBaseConfirmDialog
            open={confirmOpen}
            mergeBase={mergeBase}
            branchName={issue.branchName}
            onOpenChange={setConfirmOpen}
            onConfirm={confirmMergeBase}
          />
        </>
      ) : null}
      {showSyncFromCommits ? (
        <SyncFromCommitsButton
          sync={commitSync.data}
          failed={commitSync.isError}
          pending={syncFromCommits.isPending}
          onSync={() => syncFromCommits.mutate()}
        />
      ) : null}
    </OverviewActionsToolbarShell>
  );
}

export function OverviewIconToolbar({ issue }: { issue: IssueDetail }) {
  if (issue.kind === "story") return <StoryOverviewIconToolbar issue={issue} />;
  if (issue.kind === "root") return <RootOverviewIconToolbar issue={issue} />;
  return null;
}
