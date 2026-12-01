import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type { EffortDetail } from "@server/services/efforts";
import { ShellInlineFault } from "@/app/shell-state";
import { RosterActiveRunIndicator } from "@/features/agents/components/conversation-list-item";
import { TabButton } from "@/components/ui/tab-button";
import { useOutlineMockupStackQuery } from "../api/outline-mockups";
import {
  CHANNEL_SESSIONS_REFETCH_INTERVAL_MS,
  useChannelSessionsQuery,
} from "../api/queries";
import { useChannelTabIndicator } from "../hooks/use-channel-tab-indicator";
import {
  resolveEffortChannelTab,
  visibleEffortChannels,
} from "../lib/effort-channel-visibility";
import {
  issueDetailChannelLabel,
  writeEffortChannelTabParam,
} from "../lib/issue-detail-tabs";
import type { OutlineChannel } from "../lib/outline-session-role";
import { ChannelTranscriptPanel } from "./channel-transcript-panel";
import { DetailEyebrow } from "./detail-section";
import { OutlineMockupsPanel } from "./outline-mockups-panel";

function EffortChannelTab({
  effortId,
  channel,
  selected,
  onSelect,
}: {
  effortId: string;
  channel: OutlineChannel;
  selected: boolean;
  onSelect: () => void;
}) {
  const indicator = useChannelTabIndicator(effortId, channel);
  return (
    <TabButton
      selected={selected}
      tone={indicator === "awaiting-human" ? "warning" : "current"}
      onClick={onSelect}
      data-testid={`effort-channel-tab-${channel}`}
      data-channel-tab-indicator={indicator ?? undefined}
    >
      {issueDetailChannelLabel(channel)}
      <RosterActiveRunIndicator activeRun={indicator === "active-run"} />
    </TabButton>
  );
}

/**
 * Planning, Decomposition, and Mockups for one Effort. The block is omitted
 * when none of them apply; the idea editor elsewhere on the page stays.
 */
export function EffortChannels({
  effort,
  projectId,
}: {
  effort: EffortDetail;
  projectId: string;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const planning = useChannelSessionsQuery(effort.id, "planning");
  const decomposition = useChannelSessionsQuery(effort.id, "decomposition");
  const mockups = useChannelSessionsQuery(effort.id, "mockups");
  const stack = useOutlineMockupStackQuery(effort.id, {
    refetchInterval: CHANNEL_SESSIONS_REFETCH_INTERVAL_MS,
  });
  const planningSessions = planning.data;
  const decompositionSessions = decomposition.data;
  const mockupSessions = mockups.data;
  const stackStatus = stack.data;
  // A refetch can fail after a successful load. Visibility keeps the data it
  // already has; a fault is only for a load that never returned data.
  const failed =
    (planning.isError && planningSessions === undefined) ||
    (decomposition.isError && decompositionSessions === undefined) ||
    (mockups.isError && mockupSessions === undefined) ||
    (stack.isError && stackStatus === undefined);

  const visible = useMemo(() => {
    if (
      planningSessions === undefined ||
      decompositionSessions === undefined ||
      mockupSessions === undefined ||
      stackStatus === undefined
    ) {
      return null;
    }
    return visibleEffortChannels({
      ideaText: effort.ideaText,
      outlineSaved: effort.outline !== undefined,
      concludedAt: effort.concludedAt,
      outOfBand: effort.outOfBand,
      sessionsByChannel: {
        planning: planningSessions,
        decomposition: decompositionSessions,
        mockups: mockupSessions,
      },
      mockupStack: stackStatus,
    });
  }, [
    planningSessions,
    decompositionSessions,
    mockupSessions,
    stackStatus,
    effort.ideaText,
    effort.outline,
    effort.concludedAt,
    effort.outOfBand,
  ]);

  const raw = searchParams.get("tab");
  const active = useMemo(
    () => (visible === null ? null : resolveEffortChannelTab(raw, visible)),
    [visible, raw],
  );

  useEffect(() => {
    // Partial session or stack data must not replace a deep link.
    if (visible === null) return;
    if (raw === active) return;
    setSearchParams(
      (prev) => {
        if (active === null) {
          const next = new URLSearchParams(prev);
          next.delete("tab");
          return next;
        }
        return writeEffortChannelTabParam(prev, active);
      },
      { replace: true },
    );
  }, [visible, raw, active, setSearchParams]);

  if (failed) {
    return (
      <section className="flex flex-col gap-3" data-testid="effort-channels">
        <DetailEyebrow>Agent channels</DetailEyebrow>
        <ShellInlineFault
          message="Agent channels failed to load."
          hint="Reload the effort to read them again."
        />
      </section>
    );
  }

  if (visible === null || active === null) return null;

  return (
    <section className="flex flex-col gap-3" data-testid="effort-channels">
      <DetailEyebrow>Agent channels</DetailEyebrow>
      <div
        role="tablist"
        aria-label="Agent channels"
        className="flex flex-wrap gap-1 border-b border-border"
      >
        {visible.map((channel) => (
          <EffortChannelTab
            key={channel}
            effortId={effort.id}
            channel={channel}
            selected={active === channel}
            onSelect={() =>
              setSearchParams((prev) => writeEffortChannelTabParam(prev, channel), {
                replace: true,
              })
            }
          />
        ))}
      </div>
      <div
        role="tabpanel"
        aria-label={issueDetailChannelLabel(active)}
        className="flex min-h-0 flex-col has-[[data-testid=channel-transcript-panel]]:h-[min(40rem,70dvh)]"
      >
        {active === "mockups" ? (
          <OutlineMockupsPanel issueId={effort.id} projectId={projectId} />
        ) : (
          <ChannelTranscriptPanel
            issueId={effort.id}
            effort={effort}
            channel={active}
            label={issueDetailChannelLabel(active)}
            projectId={projectId}
          />
        )}
      </div>
    </section>
  );
}
