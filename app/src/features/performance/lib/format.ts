import type { TraceNameStats } from "@server/services/trace-read";
import { commentDayLabel } from "@/features/issues/components/comments/marker";

export type SlowestNamesSort = "p95" | "p50";

export const STATS_WINDOW_DAYS = 30;
export const DAY_MS = 86_400_000;

export interface StatsWindowRange {
  from: string;
  to: string;
}

/** Inclusive UTC `[from, to]` days (`YYYY-MM-DD`) covering the last 30 UTC days through `now`. */
export function statsWindowRange(now: Date = new Date()): StatsWindowRange {
  const to = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - (STATS_WINDOW_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  return { from, to };
}

/** UTC midnight timestamp (ms) for a canonical `YYYY-MM-DD` day string. */
export function utcDayStartMs(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`);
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

/** A point on a timeline axis measured from its origin, e.g. `94ms`, `-20ms` for one before it. */
export function formatOffsetMs(ms: number): string {
  return ms < 0 ? `-${formatDurationMs(-ms)}` : formatDurationMs(ms);
}

/** Where an unsettled interaction was cut off, which is not how long it took. */
export function formatStillPending(ms: number): string {
  return `still pending at ${formatDurationMs(ms)}`;
}

export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

/** Memory in whole mebibytes, e.g. `412 MB`. */
export function formatMemory(bytes: number): string {
  return `${formatCount(Math.round(bytes / 1_048_576))} MB`;
}

/** Local day and clock time a trace started, e.g. `Today 09:14:02`, `Dec 4 11:28:09`. */
export function formatTraceStart(startedAt: string): string {
  const time = new Date(startedAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  return `${commentDayLabel(startedAt, { year: false })} ${time}`;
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
