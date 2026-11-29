import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  ChannelSessionListItem,
  ConversationChannel,
  IssueDetail,
} from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import {
  ShellFaultDetail,
  ShellInlineFault,
  ShellLoadingState,
  ShellState,
} from "@/app/shell-state";
import {
  ConversationThread,
  OpenThreadChrome,
} from "@/features/agents/components/conversation-thread";
import { cn } from "@/lib/utils/cn";
import {
  defaultChannelSession,
  labelPlanningSessions,
  type StartedChannelSession,
} from "../api/channel-sessions";
import { issueDetailChannelLabel } from "../lib/issue-detail-tabs";
import {
  isOutlineChannel,
  otherOutlineChannel,
} from "../lib/outline-session-role";
import { useChannelSessionsQuery } from "../api/queries";
import {
  cockpitLaunchOverlayForIssue,
  type CockpitLaunchFault,
} from "../lib/cockpit-launch-sync";
import {
  detailLaunchFaultCopy,
  DETAIL_LAUNCH_PENDING_COPY,
  launchOverlaysChannel,
  launchTranscriptSession,
} from "../lib/detail-launch-sync";
import { useParkedRootResume } from "../hooks/use-parked-root-resume";
import { isImplementingWorkRoot } from "@server/services/implementing-launch";
import { useCockpitLaunchStore } from "../store/use-cockpit-launch-store";
import { ChannelSessionOverflowMenu } from "./channel-session-overflow-menu";
import { ChannelSessionSwitcher } from "./channel-session-switcher";
import { ChannelRetroControl } from "./channel-retro-control";
import {
  ImplementingChannelEmptyState,
  ImplementingNewRunControl,
} from "./implementing-launch-control";
import { OutlineChannelBusyNote } from "./outline-channel-busy-note";
import { OutlineReviewDraftNote } from "./outline-review-draft-note";
import {
  EffortDecompositionEmptyState,
  EffortNewPlanningSessionControl,
  EffortPlanningChannelEmptyState,
} from "./effort-channel-actions";

function effortOnChannel(
  channel: ConversationChannel,
  effort: EffortDetail | undefined,
): { effort: EffortDetail; channel: "planning" | "decomposition" } | undefined {
  if (
    effort === undefined ||
    !isOutlineChannel(channel) ||
    channel === "mockups"
  ) {
    return undefined;
  }
  return { effort, channel };
}

/** Placeholder until the channel-sessions list refetch includes the new id. */
function pendingChannelSession(
  started: StartedChannelSession,
): ChannelSessionListItem {
  const now = new Date().toISOString();
  return {
    id: started.id,
    title: started.title,
    model: started.model,
    createdAt: now,
    updatedAt: now,
    archived: false,
    activeRun: true,
    awaitingHuman: false,
  };
}

function ChannelLaunchFaultBanner({ fault }: { fault: CockpitLaunchFault }) {
  return (
    <div className="px-4 pt-4" data-testid="channel-launch-fault">
      <ShellInlineFault {...detailLaunchFaultCopy(fault)} />
    </div>
  );
}

function ChannelPanelFrame({
  mobileFullViewport,
  children,
}: {
  mobileFullViewport: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden bg-card",
        !mobileFullViewport && "rounded-lg border border-border",
      )}
      data-testid="channel-transcript-panel"
      data-mobile-full-viewport={mobileFullViewport ? "true" : undefined}
    >
      {children}
    </div>
  );
}

/**
 * Full-width channel panel: Agents transcript for the channel's current
 * session, or an empty state naming what the channel is for.
 */
export function ChannelTranscriptPanel({
  issueId,
  issue,
  effort,
  channel,
  label,
  projectId,
  mobileFullViewport = false,
  onBackToOverview,
}: {
  issueId: string;
  issue?: IssueDetail;
  /** Effort page channels. Outline actions address this id. */
  effort?: EffortDetail;
  channel: ConversationChannel;
  label: string;
  projectId?: string;
  /** Phone-width issue channel: compact chrome under TopBar. */
  mobileFullViewport?: boolean;
  onBackToOverview?: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [pendingStart, setPendingStart] = useState<
    StartedChannelSession | undefined
  >();
  const pending = useCockpitLaunchStore((s) => s.pending);
  const ack = useCockpitLaunchStore((s) => s.ack);
  const fault = useCockpitLaunchStore((s) => s.fault);
  const overlay = cockpitLaunchOverlayForIssue(issueId, pending, ack);
  const launchingThis = launchOverlaysChannel(issueId, channel, overlay);
  const pendingLaunch =
    launchingThis && pending?.issueId === issueId ? pending : null;
  const effortView = effortOnChannel(channel, effort);
  const pairedChannel = effortView?.channel;
  const planningEffort =
    effortView?.channel === "planning" ? effortView.effort : undefined;
  const otherChannel = pairedChannel
    ? otherOutlineChannel(pairedChannel)
    : undefined;
  const { data, isLoading, error } = useChannelSessionsQuery(issueId, channel, {
    awaitingLaunchSession: Boolean(pendingLaunch && !pendingLaunch.resumeSession),
  });
  // Channel is unused while the paired-channel query is disabled.
  const otherSessions = useChannelSessionsQuery(
    issueId,
    otherChannel ?? "decomposition",
    { enabled: otherChannel !== undefined },
  );
  const listLoading = isLoading && !data;
  const listError = error;
  const parkedResume = useParkedRootResume(issueId, channel);
  const thisFault =
    fault?.issueId === issueId &&
    launchOverlaysChannel(issueId, channel, fault)
      ? fault
      : null;
  const launchFaultBanner = thisFault ? (
    <ChannelLaunchFaultBanner fault={thisFault} />
  ) : null;
  const implementingWorkRoot = isImplementingWorkRoot(channel, issue)
    ? issue
    : undefined;

  const listed = data ?? [];
  const sessions =
    pairedChannel === "planning" ? labelPlanningSessions(listed) : listed;
  const busyRun = otherSessions.data?.find((session) => session.activeRun);
  const busyNote =
    busyRun && otherChannel && projectId ? (
      <OutlineChannelBusyNote
        projectId={projectId}
        issueId={issueId}
        channel={otherChannel}
        runTitle={busyRun.title}
      />
    ) : null;
  const reviewDraftNote = planningEffort?.pendingDraft ? (
    <OutlineReviewDraftNote
      projectId={planningEffort.partOf}
      reviewId={planningEffort.pendingDraft.review}
    />
  ) : null;
  const launchFromList = pendingLaunch
    ? launchTranscriptSession(pendingLaunch, sessions)
    : undefined;
  // Resume keeps this id even before the sessions query returns the row.
  const launchId = launchFromList?.id ?? pendingLaunch?.resumeSession?.id;

  const sawLaunchOverlay = useRef(false);

  useEffect(() => {
    if (!launchId) return;
    setSelectedId(launchId);
  }, [launchId]);

  useEffect(() => {
    if (pending?.issueId === issueId || ack?.issueId === issueId) {
      sawLaunchOverlay.current = true;
      return;
    }
    if (!sawLaunchOverlay.current || !pendingStart) return;
    if ((data ?? []).some((session) => session.id === pendingStart.id)) {
      sawLaunchOverlay.current = false;
      return;
    }
    sawLaunchOverlay.current = false;
    setPendingStart(undefined);
    setSelectedId((id) => (id === pendingStart.id ? undefined : id));
  }, [ack?.issueId, data, issueId, pending?.issueId, pendingStart]);

  const mobileBack =
    mobileFullViewport && onBackToOverview
      ? {
          onBack: onBackToOverview,
          backAriaLabel: "Back to overview",
        }
      : undefined;

  if (listLoading) {
    if (mobileFullViewport && mobileBack) {
      return (
        <ChannelPanelFrame mobileFullViewport>
          <OpenThreadChrome
            title={label}
            onBack={mobileBack.onBack}
            backAriaLabel={mobileBack.backAriaLabel}
            runActive={false}
            events={[]}
          />
          <ShellLoadingState label={`Loading ${label.toLowerCase()} channel…`} />
        </ChannelPanelFrame>
      );
    }
    return <ShellLoadingState label={`Loading ${label.toLowerCase()} channel…`} />;
  }

  if (listError) {
    const fault = (
      <ShellState
        tone="blocked"
        eyebrow="Fault"
        title={`Could not load the ${label.toLowerCase()} channel.`}
        detail={
          <ShellFaultDetail
            message={listError.message}
            hint="Check the server, then reload."
          />
        }
      />
    );
    if (mobileFullViewport && mobileBack) {
      return (
        <ChannelPanelFrame mobileFullViewport>
          <OpenThreadChrome
            title={label}
            onBack={mobileBack.onBack}
            backAriaLabel={mobileBack.backAriaLabel}
            runActive={false}
            events={[]}
          />
          {fault}
        </ChannelPanelFrame>
      );
    }
    return fault;
  }

  // The sessions query can lag the resume click. Keep the thread on the
  // resumed id with a placeholder row until that fetch includes it.
  const resumeStandIn =
    pendingLaunch?.resumeSession && !launchFromList
      ? pendingChannelSession(pendingLaunch.resumeSession)
      : undefined;
  const defaultSession = defaultChannelSession(sessions);
  const selectedFromList = selectedId
    ? sessions.find((session) => session.id === selectedId)
    : undefined;
  const started = pendingStart ?? (launchingThis ? ack?.session : undefined);
  const pendingSession =
    started &&
    !selectedFromList &&
    (selectedId === undefined || selectedId === started.id)
      ? pendingChannelSession(started)
      : undefined;
  // The launch's session wins over an older selection. After create, keep the
  // thread mounted even before list invalidation lands.
  const selectedSession =
    launchFromList ??
    resumeStandIn ??
    selectedFromList ??
    pendingSession ??
    defaultSession;

  const onSessionStarted = (session: StartedChannelSession) => {
    setSelectedId(session.id);
    setPendingStart(session);
  };

  if (pendingLaunch && !launchId) {
    const pendingBody = (
      <ShellState
        className="border-0 bg-transparent px-4 py-8 shadow-none"
        eyebrow={label}
        title={DETAIL_LAUNCH_PENDING_COPY.title}
        detail={DETAIL_LAUNCH_PENDING_COPY.detail}
      />
    );
    return (
      <ChannelPanelFrame mobileFullViewport={mobileFullViewport}>
        <OpenThreadChrome
          title={label}
          onBack={mobileBack?.onBack}
          backAriaLabel={mobileBack?.backAriaLabel}
          runActive
          events={[]}
        />
        <div
          className="min-h-0 flex-1 overflow-y-auto"
          data-testid="channel-launch-pending"
        >
          {pendingBody}
        </div>
      </ChannelPanelFrame>
    );
  }

  if (!selectedSession) {
    const emptyAction = planningEffort ? (
      <EffortPlanningChannelEmptyState
        label={label}
        effort={planningEffort}
        blocked={Boolean(busyRun)}
        onStarted={onSessionStarted}
      />
    ) : effortView?.channel === "decomposition" ? (
      <EffortDecompositionEmptyState
        label={label}
        effort={effortView.effort}
        blocked={Boolean(busyRun)}
      />
    ) : implementingWorkRoot && projectId ? (
      <ImplementingChannelEmptyState issue={implementingWorkRoot} />
    ) : (
      <ShellState
        className="border-0 bg-transparent px-4 py-8 shadow-none"
        eyebrow={label}
        title={`No ${label.toLowerCase()} session.`}
        detail={`This channel is for ${label.toLowerCase()} work on this issue.`}
      />
    );
    const emptyBody = (
      <>
        {reviewDraftNote}
        {launchFaultBanner}
        {emptyAction}
        {busyNote}
      </>
    );

    if (mobileFullViewport && mobileBack) {
      return (
        <ChannelPanelFrame mobileFullViewport>
          <OpenThreadChrome
            title={label}
            onBack={mobileBack.onBack}
            backAriaLabel={mobileBack.backAriaLabel}
            runActive={false}
            events={[]}
          />
          <div className="min-h-0 flex-1 overflow-y-auto">{emptyBody}</div>
        </ChannelPanelFrame>
      );
    }

    return emptyBody;
  }

  const showSessionSelect = sessions.length >= 2;
  const showSessionControls = sessions.length >= 1;
  const newPlanningSession = planningEffort ? (
    <EffortNewPlanningSessionControl
      effort={planningEffort}
      disabled={Boolean(busyRun)}
      className="w-auto shrink-0"
      onStarted={onSessionStarted}
    />
  ) : null;
  const channelNewRun =
    implementingWorkRoot && projectId ? (
      <ImplementingNewRunControl issue={implementingWorkRoot} />
    ) : null;
  const retroControl = implementingWorkRoot ? (
    <ChannelRetroControl session={selectedSession} workRoot={implementingWorkRoot} />
  ) : null;
  const channelHeaderActions =
    retroControl || channelNewRun ? (
      <>
        {retroControl}
        {channelNewRun}
      </>
    ) : null;

  const overflowActions =
    showSessionControls || channelHeaderActions || newPlanningSession ? (
      <ChannelSessionOverflowMenu>
        {showSessionControls ? (
          <ChannelSessionSwitcher
            issueId={issueId}
            channel={channel}
            sessions={sessions}
            selectedId={selectedSession.id}
            onSelectedIdChange={setSelectedId}
            showSelect={showSessionSelect}
            className="border-0 px-0 py-0"
          />
        ) : null}
        {newPlanningSession}
        {channelHeaderActions ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {channelHeaderActions}
          </div>
        ) : null}
      </ChannelSessionOverflowMenu>
    ) : null;

  const sessionTrailing =
    channelHeaderActions || newPlanningSession ? (
      <>
        {channelHeaderActions}
        {newPlanningSession}
      </>
    ) : null;
  const desktopHeader = showSessionControls ? (
    <ChannelSessionSwitcher
      issueId={issueId}
      channel={channel}
      sessions={sessions}
      selectedId={selectedSession.id}
      onSelectedIdChange={setSelectedId}
      showSelect={showSessionSelect}
      trailing={sessionTrailing}
    />
  ) : sessionTrailing ? (
    <div
      className="flex min-w-0 items-center justify-end gap-2 border-b border-border px-4 py-2"
      data-testid="channel-panel-header"
    >
      {sessionTrailing}
    </div>
  ) : null;

  return (
    <ChannelPanelFrame mobileFullViewport={mobileFullViewport}>
      {mobileFullViewport ? null : desktopHeader}
      <ConversationThread
        key={selectedSession.id}
        conversationId={selectedSession.id}
        meta={{ title: selectedSession.title, model: selectedSession.model }}
        hideComposer={selectedSession.archived}
        composerDisabled={!selectedSession.archived && Boolean(busyRun)}
        composerDisabledPlaceholder={
          otherChannel
            ? `Open ${issueDetailChannelLabel(otherChannel)} to supervise the live run.`
            : undefined
        }
        composerNote={busyNote}
        pauseCancel={channel === "implementing"}
        parkedResume={parkedResume}
        onBack={mobileBack?.onBack}
        backAriaLabel={mobileBack?.backAriaLabel}
        headerActions={mobileFullViewport ? (overflowActions ?? undefined) : undefined}
        banner={
          launchFaultBanner || reviewDraftNote ? (
            <>
              {reviewDraftNote}
              {launchFaultBanner}
            </>
          ) : undefined
        }
      />
    </ChannelPanelFrame>
  );
}
