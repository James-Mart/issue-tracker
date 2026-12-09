import { useRef, useState, type KeyboardEvent } from "react";
import type { TraceSource } from "@server/schemas/trace";
import { ShellLoadingState } from "@/app/shell-state";
import { PageShell } from "@/components/page-shell";
import { DetailEyebrow } from "@/features/issues/components/detail-section";
import { useTabTitle } from "@/lib/tab-title/use-tab-title";
import { cn } from "@/lib/utils/cn";
import { useTraceStatsQuery } from "../api/queries";
import {
  STATS_WINDOW_DAYS,
  statsWindowRange,
  type SlowestNamesSort,
} from "../lib/format";
import { PerformanceQueryFault } from "./performance-panel";
import { RecentTracesCard } from "./recent-traces-card";
import { SlowMarkersCard } from "./slow-markers-card";
import { SlowestNamesCard } from "./slowest-names-card";
import { TraceTimelineCard } from "./trace-timeline-card";
import { usePerformanceSelection } from "./use-performance-selection";

interface SourceOption {
  id: TraceSource;
  label: string;
  emptyMessage: string;
}

const SOURCE_OPTIONS_BY_ID: Record<TraceSource, SourceOption> = {
  client: {
    id: "client",
    label: "Client interactions",
    emptyMessage: `No client interactions recorded in the last ${STATS_WINDOW_DAYS} days. Interact with the app to record traces.`,
  },
  server: {
    id: "server",
    label: "Server (no interaction)",
    emptyMessage: `No server requests started outside an interaction in the last ${STATS_WINDOW_DAYS} days.`,
  },
  cli: {
    id: "cli",
    label: "CLI invocations",
    emptyMessage: `No CLI invocations recorded in the last ${STATS_WINDOW_DAYS} days. Run an issue command to record one.`,
  },
};

const SOURCE_OPTIONS: readonly SourceOption[] = [
  SOURCE_OPTIONS_BY_ID.client,
  SOURCE_OPTIONS_BY_ID.server,
  SOURCE_OPTIONS_BY_ID.cli,
];

function SourceSwitcher({
  activeSource,
  onSelect,
}: {
  activeSource: TraceSource;
  onSelect: (source: TraceSource) => void;
}) {
  const buttonRefs = useRef<Partial<Record<TraceSource, HTMLButtonElement | null>>>({});

  const moveFocus = (index: number) => {
    const next = SOURCE_OPTIONS[(index + SOURCE_OPTIONS.length) % SOURCE_OPTIONS.length]!;
    onSelect(next.id);
    buttonRefs.current[next.id]?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        event.preventDefault();
        moveFocus(index + 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        event.preventDefault();
        moveFocus(index - 1);
        break;
      case "Home":
        event.preventDefault();
        moveFocus(0);
        break;
      case "End":
        event.preventDefault();
        moveFocus(SOURCE_OPTIONS.length - 1);
        break;
    }
  };

  return (
    <div
      role="tablist"
      aria-label="Trace source"
      className="grid w-full grid-cols-1 gap-0.5 rounded-md border border-border p-0.5 shell:grid-cols-3"
    >
      {SOURCE_OPTIONS.map((option, index) => {
        const selected = activeSource === option.id;
        return (
          <button
            key={option.id}
            ref={(el) => {
              buttonRefs.current[option.id] = el;
            }}
            type="button"
            role="tab"
            id={`performance-source-tab-${option.id}`}
            aria-selected={selected}
            aria-controls="performance-source-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(option.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "min-h-10 rounded-[calc(var(--radius)-2px)] px-3 py-2 text-left text-xs font-medium transition-colors touch:min-h-11",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function PerformancePage() {
  useTabTitle("Performance");
  const selection = usePerformanceSelection();
  const activeSource = selection.source;
  const [sortBy, setSortBy] = useState<SlowestNamesSort>("p95");
  const { from, to } = statsWindowRange();

  // The server source lists requests no interaction started, in every view.
  const withoutTraceId = activeSource === "server";
  const query = useTraceStatsQuery({ source: activeSource, from, withoutTraceId });

  const activeOption = SOURCE_OPTIONS_BY_ID[activeSource];

  return (
    <PageShell className="gap-6">
      <div className="flex w-full max-w-6xl flex-col gap-6">
        <header>
          <DetailEyebrow>Performance</DetailEyebrow>
          <h1 className="mt-1 font-display text-xl font-semibold text-foreground">
            Timing traces
          </h1>
          <p className="mt-1.5 max-w-[var(--content-max)] text-sm text-muted-foreground">
            Always-on traces — interactions, server requests no interaction
            started, and CLI calls on this instance.
          </p>
        </header>

        <SourceSwitcher activeSource={activeSource} onSelect={selection.selectSource} />

        <div
          role="tabpanel"
          id="performance-source-panel"
          aria-labelledby={`performance-source-tab-${activeSource}`}
          className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
        >
          <div className="min-w-0 space-y-4">
            {query.error ? (
              <PerformanceQueryFault
                error={query.error}
                query={query}
                hint="Check the server, then reload."
              />
            ) : query.isLoading || query.data == null ? (
              <ShellLoadingState label="Loading timing traces…" />
            ) : (
              <SlowestNamesCard
                names={query.data.names}
                emptyMessage={activeOption.emptyMessage}
                sortBy={sortBy}
                onSortChange={setSortBy}
                windowStartDay={from}
                windowEndDay={to}
                selectedName={selection.name}
                onSelectName={selection.selectName}
              />
            )}
            {activeSource === "client" && (
              <SlowMarkersCard
                selectedTraceId={selection.traceId}
                onSelectMarker={selection.selectMarkerTrace}
              />
            )}
          </div>

          <div className="min-w-0 space-y-4 xl:sticky xl:top-16 xl:max-h-[calc(100svh-5rem)] xl:overflow-y-auto">
            {selection.name === null ? (
              <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                Select a name to inspect its recent traces.
              </p>
            ) : (
              <RecentTracesCard
                source={activeSource}
                name={selection.name}
                withoutTraceId={withoutTraceId}
                selectedTraceId={selection.traceId}
                onSelectTrace={selection.selectTrace}
                revealRequest={selection.revealRequest}
              />
            )}
            {selection.traceId !== null && (
              <TraceTimelineCard
                traceId={selection.traceId}
                revealRequest={selection.revealRequest}
              />
            )}
          </div>
        </div>
      </div>
    </PageShell>
  );
}
