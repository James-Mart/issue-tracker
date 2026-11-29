import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import type { EffortDetail } from "@server/services/efforts";
import { RosterActiveRunIndicator } from "@/features/agents/components/conversation-list-item";
import { TabButton } from "@/components/ui/tab-button";
import { useChannelTabIndicator } from "../hooks/use-channel-tab-indicator";
import { issueDetailChannelLabel } from "../lib/issue-detail-tabs";
import {
  isOutlineChannel,
  OUTLINE_CHANNELS,
  type OutlineChannel,
} from "../lib/outline-session-role";
import { ChannelTranscriptPanel } from "./channel-transcript-panel";
import { DetailEyebrow } from "./detail-section";
import { OutlineMockupsPanel } from "./outline-mockups-panel";

/** Missing or ineligible `tab` opens Planning, as issue detail opens Overview. */
function selectedChannel(value: string | null): OutlineChannel {
  if (value !== null && isOutlineChannel(value)) return value;
  return "planning";
}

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

function writeChannelParam(
  params: URLSearchParams,
  channel: OutlineChannel,
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set("tab", channel);
  return next;
}

/**
 * Planning, Decomposition, and Mockups for one Effort, under the work tree.
 */
export function EffortChannels({
  effort,
  projectId,
}: {
  effort: EffortDetail;
  projectId: string;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get("tab");
  const active = selectedChannel(raw);

  useEffect(() => {
    if (raw === null || isOutlineChannel(raw)) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("tab");
        return next;
      },
      { replace: true },
    );
  }, [raw, setSearchParams]);

  return (
    <section className="flex flex-col gap-3" data-testid="effort-channels">
      <DetailEyebrow>Agent channels</DetailEyebrow>
      <div
        role="tablist"
        aria-label="Agent channels"
        className="flex flex-wrap gap-1 border-b border-border"
      >
        {OUTLINE_CHANNELS.map((channel) => (
          <EffortChannelTab
            key={channel}
            effortId={effort.id}
            channel={channel}
            selected={active === channel}
            onSelect={() =>
              setSearchParams((prev) => writeChannelParam(prev, channel), {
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
          <OutlineMockupsPanel
            issueId={effort.id}
            projectId={projectId}
          />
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
