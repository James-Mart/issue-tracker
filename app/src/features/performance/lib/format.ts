import type { TraceNameStats } from "@server/services/trace-read";

export type SlowestNamesSort = "p95" | "p50";

export const STATS_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

/** Inclusive UTC start day (`YYYY-MM-DD`) for the last 30 UTC days including `now`. */
export function statsWindowStartDay(now: Date = new Date()): string {
  return new Date(now.getTime() - (STATS_WINDOW_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** Concise tabular-friendly latency display, e.g. `0ms`, `4.2ms`, `890ms`, `2.1s`, `1m 12s`. */
export function formatDurationMs(ms: number): string {
  if (ms === 0) return "0ms";
  if (ms < 10) {
    const rounded = Math.round(ms * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}ms`;
  }
  const wholeMs = Math.round(ms);
  if (wholeMs < 1_000) return `${wholeMs}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  const totalSeconds = Math.round(ms / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

/** Rank trace names slowest-first by `sortBy` with deterministic tie-breakers. */
export function sortTraceNames(
  names: readonly TraceNameStats[],
  sortBy: SlowestNamesSort,
): TraceNameStats[] {
  const secondary: SlowestNamesSort = sortBy === "p50" ? "p95" : "p50";
  return [...names].sort(
    (a, b) =>
      b[sortBy] - a[sortBy] ||
      b[secondary] - a[secondary] ||
      b.count - a.count ||
      a.name.localeCompare(b.name),
  );
}
