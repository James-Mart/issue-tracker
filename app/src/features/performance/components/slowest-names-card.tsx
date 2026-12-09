import { useMemo } from "react";
import type { TraceNameStats } from "@server/services/trace-read";
import { cn } from "@/lib/utils/cn";
import {
  formatCount,
  formatDurationMs,
  sortTraceNames,
  STATS_WINDOW_DAYS,
  type SlowestNamesSort,
} from "../lib/format";
import { PerformancePanel, selectableRowClass } from "./performance-panel";
import { TrendSparkline } from "./trend-sparkline";

const SORT_OPTIONS: readonly SlowestNamesSort[] = ["p95", "p50"];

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
  selected,
  onSelect,
}: {
  rank: number;
  entry: TraceNameStats;
  sortBy: SlowestNamesSort;
  windowStartDay: string;
  windowEndDay: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        data-trace-name="slowest-name"
        onClick={onSelect}
        className={cn(
          selectableRowClass(selected),
          "shell:flex shell:items-center shell:gap-3",
        )}
      >
        <span className="block font-mono text-xs tabular-nums text-muted-foreground shell:w-7 shell:shrink-0">
          #{rank}
        </span>
        <span
          className="mt-1 block break-words font-mono text-[13px] leading-snug text-foreground shell:mt-0 shell:min-w-0 shell:flex-1 shell:truncate"
          title={entry.name}
        >
          {entry.name}
        </span>
        <span className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono text-xs tabular-nums shell:mt-0 shell:grid shell:shrink-0 shell:grid-cols-[5rem_5rem_4.5rem] shell:justify-items-end shell:gap-x-3">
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
        </span>
        <TrendSparkline
          name={entry.name}
          trend={entry.trend}
          metric={sortBy}
          windowStartDay={windowStartDay}
          windowEndDay={windowEndDay}
          className="mt-2 shell:mt-0"
        />
      </button>
    </li>
  );
}

/** The slowest names of one source, ranked by `sortBy`. Selecting one opens its recent traces. */
export function SlowestNamesCard({
  names,
  emptyMessage,
  sortBy,
  onSortChange,
  windowStartDay,
  windowEndDay,
  selectedName,
  onSelectName,
}: {
  names: readonly TraceNameStats[];
  emptyMessage: string;
  sortBy: SlowestNamesSort;
  onSortChange: (next: SlowestNamesSort) => void;
  windowStartDay: string;
  windowEndDay: string;
  selectedName: string | null;
  onSelectName: (name: string) => void;
}) {
  const ranked = useMemo(() => sortTraceNames(names, sortBy), [names, sortBy]);
  const secondaryMetric = sortBy === "p95" ? "p50" : "p95";

  return (
    <PerformancePanel
      headingId="slowest-names-heading"
      title={`Slowest names · ${STATS_WINDOW_DAYS} days`}
      description={`Ranked by ${sortBy}, with ${secondaryMetric}, count, and ${STATS_WINDOW_DAYS}-day ${sortBy} trend.`}
      action={<SortSwitch sortBy={sortBy} onChange={onSortChange} />}
    >
      {ranked.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">{emptyMessage}</p>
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
              selected={entry.name === selectedName}
              onSelect={() => onSelectName(entry.name)}
            />
          ))}
        </ol>
      )}
    </PerformancePanel>
  );
}
