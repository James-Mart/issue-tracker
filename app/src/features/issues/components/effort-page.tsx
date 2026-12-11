import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { ProjectLabel } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { StateIcon } from "@/components/ui/rail";
import type { UploadAttachmentMutation } from "../hooks/use-issue-detail-file-upload";
import { useLifecycleAction } from "../hooks/use-lifecycle-action";
import { useOpenOrCreateStoryReview } from "@/features/reviews/hooks/use-open-or-create-story-review";
import { effortActivityState, effortFinished } from "../lib/effort-detail";
import type { LifecycleAction, LifecycleSettingsField, StageId } from "../lib/effort-lifecycle";
import { STAGE_PARAM, selectedStage, writeStageParam } from "../lib/effort-stage";
import { readStageRunParam, writeStageRunParam } from "../lib/stage-runs";
import { ArchiveToggleButton } from "./archive-issue-button";
import { CopyTextButton } from "./copy-text-button";
import { useDiscardProposalsConfirm } from "./discard-proposals-confirm-dialog";
import {
  EffortConversationsButton,
  EffortConversationsSheet,
  type ConversationsTarget,
} from "./effort-conversations";
import { EffortHeaderLabelRow } from "./effort-header-labels";
import { EffortIdeaPanel } from "./effort-idea-panel";
import { EffortNotesEditor } from "./effort-notes-editor";
import {
  useStoryMergeConfirm,
  useStoryOpenPullRequestDialog,
} from "./effort-story-landing";
import {
  EffortHeaderOverflowMenu,
  EffortNeedsAttentionBanner,
} from "./effort-needs-attention";
import { EffortSettingsButton } from "./effort-settings-dialog";
import { EffortOutlinePanel } from "./effort-outline-panel";
import { EffortStageRuns } from "./effort-stage-runs";
import { EffortPlanDialog } from "./effort-plan-dialog";
import { RootEffectButton, rootEffectOf } from "./effort-root-actions";
import { EffortShapeGate, useShapeGateReview } from "./effort-shape-gate";
import { LifecycleActionButton, StageStrip, stripActionsOf } from "./effort-stage-strip";
import { EffortStageTabs } from "./effort-stage-tabs";
import { EffortWorkDialog, type WorkDialog } from "./effort-work-dialog";
import { EffortWorkRootPanel } from "./effort-work-root-panel";

function EffortHeader({
  effort,
  catalog,
  disabled,
}: {
  effort: EffortDetail;
  catalog: ProjectLabel[];
  disabled: readonly LifecycleSettingsField[];
}) {
  const state = effortActivityState(effort.lifecycle);
  return (
    <header
      className="flex flex-col"
      data-testid="effort-detail-header"
      data-archived={effort.archived ? "true" : "false"}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          {/* 12px disc, centered on the first text-xl line (28px). */}
          <StateIcon
            state={state}
            live={state === "in-flight"}
            className="mt-2"
          />
          <h1 className="min-w-0 break-words text-xl font-semibold tracking-tight text-foreground">
            {effort.title}
          </h1>
          {effortFinished(effort.lifecycle) ? (
            <span
              className="mt-1.5 shrink-0 font-mono text-xs text-muted-foreground"
              data-testid="effort-merged"
            >
              Merged
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden shell:flex">
            <ArchiveToggleButton
              id={effort.id}
              archived={effort.archived}
              testId="effort-archive"
              className="shrink-0"
            />
          </div>
          <EffortSettingsButton effort={effort} disabled={disabled} />
          <EffortHeaderOverflowMenu effort={effort} />
        </div>
      </div>
      <span className="mt-0.5 inline-flex items-center gap-0.5">
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {effort.id}
        </span>
        <CopyTextButton
          text={effort.id}
          label="Copy id"
          className="shrink-0 text-muted-foreground"
        />
      </span>
      <EffortHeaderLabelRow
        effortId={effort.id}
        labels={effort.labels}
        catalog={catalog}
        codeApprovalRequired={effort.codeApprovalRequired === true}
      />
    </header>
  );
}

type PlanDialogState = { open: boolean; reopened: boolean };
type WorkDialogState = PlanDialogState & { dialog: WorkDialog };

/** Effort detail: header, settings, the three stage tabs, one stage panel, and notes. */
export function EffortPage({
  effort,
  catalog,
  ideaUpload,
}: {
  effort: EffortDetail;
  catalog: ProjectLabel[];
  ideaUpload: UploadAttachmentMutation;
}) {
  const { lifecycle } = effort;
  const [searchParams, setSearchParams] = useSearchParams();
  const selected = selectedStage(searchParams.get(STAGE_PARAM), lifecycle.stages);
  const stage = lifecycle.stages.find((item) => item.stage === selected)!;
  const outline = lifecycle.stages.find((item) => item.stage === "outline")!;
  const workRoot = lifecycle.stages.find((item) => item.stage === "workRoot")!;
  const wait = lifecycle.waits.find((item) => item.stage === selected);
  const [conversations, setConversations] = useState<
    (ConversationsTarget & { stage: StageId }) | undefined
  >();
  const [plan, setPlan] = useState<PlanDialogState>({ open: false, reopened: false });
  const [work, setWork] = useState<WorkDialogState>({
    dialog: "decompose",
    open: false,
    reopened: false,
  });
  const shapeGate = useShapeGateReview(wait);
  const reviews = useOpenOrCreateStoryReview(effort.partOf);
  const openPr = useStoryOpenPullRequestDialog(effort.partOf);
  const merge = useStoryMergeConfirm(effort.partOf);
  const discard = useDiscardProposalsConfirm(effort.id);
  const action = useLifecycleAction(effort, {
    onDialog: (dialog) =>
      dialog === "plan"
        ? setPlan({ open: true, reopened: false })
        : setWork({ dialog, open: true, reopened: false }),
    onSlideOver: (sessionId, focusComposer) =>
      setConversations({ stage: selected, sessionId, focusComposer }),
    onDiscardProposals: discard.requestDiscard,
    onReviewShape: shapeGate.onReviewShape,
  });
  const outlineDisabled = outline.settings?.disabled ?? [];

  const renderAction = (item: LifecycleAction) => {
    const effect = rootEffectOf(item);
    // The lifecycle offers a root's Queue, Pause, and Resume only while it has that root.
    return effect ? (
      <RootEffectButton key={item.label} action={item} effect={effect} root={lifecycle.root!} />
    ) : (
      <LifecycleActionButton
        key={item.label}
        action={item}
        pending={action.pendingLabel === item.label}
        disabled={action.isDisabled(item)}
        onAction={action.run}
      />
    );
  };
  const onSelect = (next: StageId) =>
    setSearchParams(
      (prev) => writeStageRunParam(writeStageParam(prev, next), undefined),
      { replace: true },
    );
  const setRunId = useCallback(
    (conversationId: string | undefined) => {
      setSearchParams((prev) => writeStageRunParam(prev, conversationId), { replace: true });
    },
    [setSearchParams],
  );
  const runId = readStageRunParam(searchParams);
  const rootMerged = lifecycle.root?.state === "merged";
  const stripActions = stripActionsOf(stage, wait);
  const onStrip = new Set(stripActions.map((item) => item.label));
  const offStrip = (items: LifecycleAction[]) =>
    items.filter((item) => !onStrip.has(item.label)).map(renderAction);
  const body = { stage, actions: offStrip(stage.actions) };
  const openConversations = () => setConversations({ stage: selected });

  return (
    <div className="flex flex-col gap-4" data-testid="effort-detail">
      <EffortHeader effort={effort} catalog={catalog} disabled={outlineDisabled} />
      <EffortNeedsAttentionBanner effort={effort} />
      <EffortStageTabs stages={lifecycle.stages} selected={selected} onSelect={onSelect} />
      <div
        id="effort-stage-panel"
        role="tabpanel"
        aria-labelledby={`effort-stage-tab-${selected}`}
        className="flex flex-col gap-4"
        data-testid="effort-stage-panel"
        data-stage={selected}
      >
        <StageStrip
          stage={stage}
          wait={wait}
          stripActions={stripActions}
          ownerId={effort.id}
          waitActionOpen={shapeGate.openRootId !== undefined}
          renderAction={renderAction}
        />
        {selected === "idea" ? (
          <EffortIdeaPanel effort={effort} stage={stage} ideaUpload={ideaUpload} />
        ) : null}
        {selected === "outline" ? (
          <EffortOutlinePanel
            effort={effort}
            {...body}
            onPlanSettings={() => setPlan({ open: true, reopened: true })}
          />
        ) : null}
        {selected === "workRoot" ? (
          shapeGate.openRootId !== undefined ? (
            <EffortShapeGate
              key={shapeGate.openRootId}
              effortId={effort.id}
              rootId={shapeGate.openRootId}
              onRefine={(sessionId) =>
                setConversations({ stage: selected, sessionId, focusComposer: true })
              }
              onDiscard={discard.requestDiscard}
            />
          ) : (
            <EffortWorkRootPanel
              effort={effort}
              {...body}
              rootActions={offStrip(lifecycle.root?.actions ?? [])}
              wait={wait}
              reviews={reviews}
              onOpenPullRequest={openPr.requestOpenPullRequest}
              onMergeStory={merge.requestMerge}
              onSettings={(dialog) => setWork({ dialog, open: true, reopened: true })}
            />
          )
        ) : null}
        {selected === "outline" || selected === "workRoot" ? (
          <>
            <EffortStageRuns
              key={selected}
              effortId={effort.id}
              stage={stage}
              rootMerged={rootMerged}
              runId={runId}
              onRunId={setRunId}
            />
            <EffortConversationsButton stage={stage} onOpen={openConversations} />
          </>
        ) : null}
      </div>
      <EffortNotesEditor effort={effort} />
      {conversations ? (
        <EffortConversationsSheet
          effort={effort}
          stage={lifecycle.stages.find((item) => item.stage === conversations.stage)!}
          target={conversations}
          onClose={() => setConversations(undefined)}
        />
      ) : null}
      <EffortPlanDialog
        effort={effort}
        open={plan.open}
        reopened={plan.reopened}
        disabled={outlineDisabled}
        onOpenChange={(open) => setPlan((prev) => ({ ...prev, open }))}
      />
      {openPr.dialog}
      {merge.dialog}
      {discard.dialog}
      <EffortWorkDialog
        effort={effort}
        dialog={work.dialog}
        open={work.open}
        reopened={work.reopened}
        disabled={workRoot.settings?.disabled ?? []}
        onOpenChange={(open) => setWork((prev) => ({ ...prev, open }))}
      />
    </div>
  );
}
