import type { TraceSource, TraceSummary } from "@server/schemas/trace";
import { shortSha } from "@/lib/utils/short-sha";
import { RECENT_TRACES_LIMIT, useRecentTracesQuery } from "../api/queries";
import { formatDurationMs, formatTraceStart } from "../lib/format";
import { PanelQueryBody, PerformancePanel, selectableRowClass } from "./performance-panel";
import { TraceStateBadge } from "./trace-state-badge";
import { useDetailPanelReveal, type PanelRevealRequest } from "./use-detail-panel-reveal";

function RecentTraceRow({
  trace,
  selected,
  onSelect,
}: {
  trace: TraceSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        data-trace-name="recent-trace"
        onClick={onSelect}
        className={selectableRowClass(selected)}
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-xs tabular-nums">
          <span className="text-muted-foreground">{formatTraceStart(trace.startedAt)}</span>
          <TraceStateBadge state={trace.state} />
          <span className="ml-auto flex items-baseline gap-3">
            <span className="text-foreground">
              {/* An unsettled interaction was cut off at 15 s; that is not how long it took. */}
              {trace.state === "unsettled" ? "pending" : formatDurationMs(trace.durationMs)}
            </span>
            <span className="text-muted-foreground">
              git {trace.sha === null ? "—" : shortSha(trace.sha)}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}

/** The newest traces of one name, with how each ended and the app git sha that ran it. Selecting one opens its timeline. */
export function RecentTracesCard({
  source,
  name,
  withoutTraceId,
  selectedTraceId,
  onSelectTrace,
  revealRequest,
}: {
  source: TraceSource;
  name: string;
  withoutTraceId: boolean;
  selectedTraceId: string | null;
  onSelectTrace: (traceId: string) => void;
  revealRequest: PanelRevealRequest | null;
}) {
  const query = useRecentTracesQuery({ source, name, withoutTraceId });
  const sectionRef = useDetailPanelReveal("traces", revealRequest, !query.isPending);

  return (
    <PerformancePanel
      sectionRef={sectionRef}
      headingId="recent-traces-heading"
      title="Recent traces"
      description={
        <>
          <span className="block break-words font-mono text-[13px] leading-snug text-foreground">
            {name}
          </span>
          <span className="mt-0.5 block">
            Newest {RECENT_TRACES_LIMIT}. Select a trace to open its timeline.
          </span>
        </>
      }
    >
      <PanelQueryBody
        query={query}
        loadingLabel="Loading recent traces…"
        faultHint="Check the server, then reload."
      >
        {({ traces }) =>
          traces.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              No traces of this name are in the store. Pick another name.
            </p>
          ) : (
            <ol className="divide-y divide-border">
              {traces.map((trace) => (
                <RecentTraceRow
                  key={trace.id}
                  trace={trace}
                  selected={trace.id === selectedTraceId}
                  onSelect={() => onSelectTrace(trace.id)}
                />
              ))}
            </ol>
          )
        }
      </PanelQueryBody>
    </PerformancePanel>
  );
}
