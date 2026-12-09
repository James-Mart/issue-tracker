import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import type { TraceSource } from "@server/schemas/trace";
import type { TraceNameStats } from "@server/services/trace-read";
import { ShellInlineFault, ShellLoadingState } from "@/app/shell-state";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { useTabTitle } from "@/lib/tab-title/use-tab-title";
import { cn } from "@/lib/utils/cn";
import { useTraceStatsQuery } from "../api/queries";
import {
  formatCount,
  formatDurationMs,
  sortTraceNames,
  STATS_WINDOW_DAYS,
  statsWindowRange,
  type SlowestNamesSort,
} from "../lib/format";
import { TrendSparkline } from "./trend-sparkline";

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

const SORT_OPTIONS: readonly SlowestNamesSort[] = ["p95", "p50"];

function isTraceSource(value: string): value is TraceSource {
  return Object.hasOwn(SOURCE_OPTIONS_BY_ID, value);
}

/** Absent or unrecognized `?source=` query values intentionally land on the default client tab. */
function parseSourceParam(raw: string | null): TraceSource {
  return raw !== null && isTraceSource(raw) ? raw : "client";
}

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

function SortSwitch({
  sortBy,
  onChange,
}: {
  sortBy: SlowestNamesSort;
  onChange: (next: SlowestNamesSort) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Rank slowest names by"
      className="inline-flex shrink-0 items-center rounded-md border border-border bg-background p-0.5"
    >
      {SORT_OPTIONS.map((metric) => {
        const active = sortBy === metric;
        return (
          <button
            key={metric}
            type="button"
            aria-pressed={active}
            data-trace-name={`sort-${metric}`}
            onClick={() => onChange(metric)}
            className={cn(
              "rounded-[calc(var(--radius)-3px)] px-2.5 py-1 font-mono text-xs tabular-nums transition-colors touch:min-h-9",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "bg-secondary font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {metric}
          </button>
        );
      })}
    </div>
  );
}

function SlowestNameRow({
  rank,
  entry,
  sortBy,
  windowStartDay,
  windowEndDay,
}: {
  rank: number;
  entry: TraceNameStats;
  sortBy: SlowestNamesSort;
  windowStartDay: string;
  windowEndDay: string;
}) {
  return (
    <li className="px-4 py-3 shell:flex shell:items-center shell:gap-3">
      <span className="block font-mono text-xs tabular-nums text-muted-foreground shell:w-7 shell:shrink-0">
        #{rank}
      </span>
      <span
        className="mt-1 block break-words font-mono text-[13px] leading-snug text-foreground shell:mt-0 shell:min-w-0 shell:flex-1 shell:truncate"
        title={entry.name}
      >
        {entry.name}
      </span>
      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono text-xs tabular-nums shell:mt-0 shell:grid shell:shrink-0 shell:grid-cols-[5rem_5rem_4.5rem] shell:justify-items-end shell:gap-x-3">
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-muted-foreground">p50</span>
          <span
            className={
              sortBy === "p50"
                ? "font-semibold text-foreground"
                : "text-foreground/80"
            }
          >
            {formatDurationMs(entry.p50)}
          </span>
        </span>
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-muted-foreground">p95</span>
          <span
            className={
              sortBy === "p95"
                ? "font-semibold text-foreground"
                : "text-foreground/80"
            }
          >
            {formatDurationMs(entry.p95)}
          </span>
        </span>
        <span className="text-muted-foreground">
          n={formatCount(entry.count)}
        </span>
      </div>
      <TrendSparkline
        name={entry.name}
        trend={entry.trend}
        metric={sortBy}
        windowStartDay={windowStartDay}
        windowEndDay={windowEndDay}
        className="mt-2 shell:mt-0"
      />
    </li>
  );
}

function SlowestNamesCard({
  source,
  names,
  sortBy,
  onSortChange,
  windowStartDay,
  windowEndDay,
}: {
  source: SourceOption;
  names: readonly TraceNameStats[];
  sortBy: SlowestNamesSort;
  onSortChange: (next: SlowestNamesSort) => void;
  windowStartDay: string;
  windowEndDay: string;
}) {
  const ranked = useMemo(() => sortTraceNames(names, sortBy), [names, sortBy]);
  const secondaryMetric = sortBy === "p95" ? "p50" : "p95";

  return (
    <section
      aria-labelledby="slowest-names-heading"
      className="max-w-3xl overflow-hidden rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2
            id="slowest-names-heading"
            className="font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-[hsl(var(--current))]"
          >
            Slowest names · {STATS_WINDOW_DAYS} days
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Ranked by {sortBy}, with {secondaryMetric}, count, and{" "}
            {STATS_WINDOW_DAYS}-day {sortBy} trend.
          </p>
        </div>
        <SortSwitch sortBy={sortBy} onChange={onSortChange} />
      </div>
      {ranked.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          {source.emptyMessage}
        </p>
      ) : (
        <ol className="divide-y divide-border">
          {ranked.map((entry, index) => (
            <SlowestNameRow
              key={`${entry.source}:${entry.name}`}
              rank={index + 1}
              entry={entry}
              sortBy={sortBy}
              windowStartDay={windowStartDay}
              windowEndDay={windowEndDay}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

export function PerformancePage() {
  useTabTitle("Performance");
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSource = parseSourceParam(searchParams.get("source"));
  const [sortBy, setSortBy] = useState<SlowestNamesSort>("p95");
  const { from, to } = statsWindowRange();

  const query = useTraceStatsQuery({
    source: activeSource,
    from,
    withoutTraceId: activeSource === "server",
  });

  const activeOption = SOURCE_OPTIONS_BY_ID[activeSource];

  const selectSource = (next: TraceSource) => {
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        if (next === "client") updated.delete("source");
        else updated.set("source", next);
        return updated;
      },
      { replace: true },
    );
  };

  return (
    <PageShell className="gap-6">
      <div className="flex w-full max-w-6xl flex-col gap-6">
        <header>
          <p className="font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-[hsl(var(--current))]">
            Performance
          </p>
          <h1 className="mt-1 font-display text-xl font-semibold text-foreground">
            Timing traces
          </h1>
          <p className="mt-1.5 max-w-[var(--content-max)] text-sm text-muted-foreground">
            Always-on traces — interactions, server requests no interaction
            started, and CLI calls on this instance.
          </p>
        </header>

        <SourceSwitcher activeSource={activeSource} onSelect={selectSource} />

        <div
          role="tabpanel"
          id="performance-source-panel"
          aria-labelledby={`performance-source-tab-${activeSource}`}
        >
          {query.error ? (
            <ShellInlineFault
              message={query.error.message}
              hint="Check the server, then reload."
              action={
                <Button
                  variant="primary"
                  disabled={query.isFetching}
                  onClick={() => {
                    void query.refetch();
                  }}
                >
                  Reload
                </Button>
              }
            />
          ) : query.isLoading || query.data == null ? (
            <ShellLoadingState label="Loading timing traces…" />
          ) : (
            <SlowestNamesCard
              source={activeOption}
              names={query.data.names}
              sortBy={sortBy}
              onSortChange={setSortBy}
              windowStartDay={from}
              windowEndDay={to}
            />
          )}
        </div>
      </div>
    </PageShell>
  );
}
