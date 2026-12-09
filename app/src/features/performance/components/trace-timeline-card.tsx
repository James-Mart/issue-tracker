import type { TraceSummary } from "@server/schemas/trace";
import { shortSha } from "@/lib/utils/short-sha";
import { useTraceQuery } from "../api/queries";
import { formatDurationMs, formatStillPending, formatTraceStart } from "../lib/format";
import { requestStatusLabel, traceProjectId, tracePath } from "../lib/trace-attrs";
import { PanelQueryBody, PerformancePanel } from "./performance-panel";
import { TraceStateBadge } from "./trace-state-badge";
import { TraceTimeline } from "./trace-timeline";
import { useDetailPanelReveal, type PanelRevealRequest } from "./use-detail-panel-reveal";

function Attribute({ label, value }: { label: string; value: string | null }) {
  if (value === null) return null;
  return (
    <div className="flex min-w-0 items-baseline gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-all text-foreground">{value}</dd>
    </div>
  );
}

function TraceAttributes({ trace }: { trace: TraceSummary }) {
  return (
    <div className="border-b border-border px-4 py-3">
      <p className="break-words font-mono text-[13px] leading-snug text-foreground">
        {trace.name}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-xs tabular-nums">
        <TraceStateBadge state={trace.state} />
        {trace.state === "unsettled" ? (
          <span className="text-muted-foreground">{formatStillPending(trace.durationMs)}</span>
        ) : (
          <span className="text-foreground">{formatDurationMs(trace.durationMs)}</span>
        )}
        {trace.state === "superseded" && (
          <span className="text-muted-foreground">a newer input cut it off</span>
        )}
      </div>
      <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs">
        <Attribute label="project" value={traceProjectId(trace)} />
        <Attribute label="path" value={tracePath(trace)} />
        <Attribute
          label="status"
          value={trace.source === "server" ? requestStatusLabel(trace) : null}
        />
        <Attribute label="git" value={trace.sha === null ? null : shortSha(trace.sha)} />
        <Attribute label="started" value={formatTraceStart(trace.startedAt)} />
      </dl>
    </div>
  );
}

/** The timeline of one trace across client and server, under the attributes that place it. */
export function TraceTimelineCard({
  traceId,
  revealRequest,
}: {
  traceId: string;
  revealRequest: PanelRevealRequest | null;
}) {
  const query = useTraceQuery(traceId);
  const sectionRef = useDetailPanelReveal("timeline", revealRequest, !query.isPending);

  return (
    <PerformancePanel
      sectionRef={sectionRef}
      headingId="trace-timeline-heading"
      title="Trace timeline"
      description="Where the time went, on one axis from the start of the trace."
    >
      <PanelQueryBody
        query={query}
        loadingLabel="Loading trace…"
        faultHint="Pick another trace, or reload."
      >
        {(shown) => (
          <>
            <TraceAttributes trace={shown.trace.summary} />
            <TraceTimeline shown={shown} />
          </>
        )}
      </PanelQueryBody>
    </PerformancePanel>
  );
}
