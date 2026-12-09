import { statSync } from "node:fs";
import { tracesDir } from "../config.js";
import {
  foldedInteractionName,
  interactionRoute,
  traceSummarySchema,
  type TraceSummary,
} from "../schemas/trace.js";
import { readSegment, type TraceSegment } from "./trace-store.js";

export interface DurationPercentiles {
  p50: number;
  p95: number;
}

export interface DurationHistogram {
  /** Sorted ascending `[durationMs, count]` pairs. */
  entries: Array<readonly [number, number]>;
  totalCount: number;
}

export interface SegmentHistogramAggregate {
  histogram: DurationHistogram;
  /** Precomputed nearest-rank percentiles; `null` when `histogram.totalCount === 0`. */
  percentiles: DurationPercentiles | null;
}

export interface SegmentNameAggregate {
  all: SegmentHistogramAggregate;
  withoutTraceId: SegmentHistogramAggregate;
}

export interface ClosedDaySegmentAggregate {
  size: number;
  mtimeMs: number;
  names: Map<string, SegmentNameAggregate>;
  folded: Map<string, Set<string>>;
  malformedLines: number;
}

/** Cached per-day aggregates for closed summary segments (`day < todayUtc`), keyed by segment path. */
let closedDayAggregates = new Map<string, ClosedDaySegmentAggregate>();
/** `tracesDir` the cache belongs to; switches reset the cache. */
let aggregateCacheDir: string | null = null;

function ensureAggregateCacheDir(): void {
  if (aggregateCacheDir !== tracesDir) {
    closedDayAggregates = new Map();
    aggregateCacheDir = tracesDir;
  }
}

export function addDurationCount(counts: Map<number, number>, durationMs: number, delta = 1): void {
  counts.set(durationMs, (counts.get(durationMs) ?? 0) + delta);
}

export function toHistogram(counts: Map<number, number>): DurationHistogram {
  const entries = [...counts.entries()].sort(([a], [b]) => a - b);
  let totalCount = 0;
  for (const [, count] of entries) totalCount += count;
  return { entries, totalCount };
}

/** Nearest-rank p50 and p95 in one walk over an ascending non-empty histogram. */
export function percentilesFromHistogram(histogram: DurationHistogram): DurationPercentiles {
  const p50Index = Math.ceil((50 * histogram.totalCount) / 100) - 1;
  const p95Index = Math.ceil((95 * histogram.totalCount) / 100) - 1;
  let seen = 0;
  let p50: number | undefined;
  let p95: number | undefined;
  for (const [duration, count] of histogram.entries) {
    seen += count;
    if (p50 === undefined && seen > p50Index) p50 = duration;
    if (seen > p95Index) {
      p95 = duration;
      break;
    }
  }
  if (p50 === undefined || p95 === undefined) {
    throw new Error(`percentiles out of range for histogram count ${histogram.totalCount}`);
  }
  return { p50, p95 };
}

export function toSegmentHistogramAggregate(counts: Map<number, number>): SegmentHistogramAggregate {
  const histogram = toHistogram(counts);
  return {
    histogram,
    percentiles: histogram.totalCount === 0 ? null : percentilesFromHistogram(histogram),
  };
}

export function addFoldedName(
  foldedByRoute: Map<string, Set<string>>,
  route: string,
  foldedName: string,
): void {
  let routeNames = foldedByRoute.get(route);
  if (!routeNames) {
    routeNames = new Set();
    foldedByRoute.set(route, routeNames);
  }
  routeNames.add(foldedName);
}

export function recordFoldedRoute(
  foldedByRoute: Map<string, Set<string>>,
  trace: TraceSummary,
): void {
  const route = interactionRoute(trace.attrs);
  const foldedName = foldedInteractionName(trace.attrs);
  if (route && foldedName) addFoldedName(foldedByRoute, route, foldedName);
}

export function mergeFoldedRoutes(
  target: Map<string, Set<string>>,
  source: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  for (const [route, routeNames] of source) {
    for (const foldedName of routeNames) addFoldedName(target, route, foldedName);
  }
}

function buildClosedDayAggregate(
  segment: TraceSegment,
  size: number,
  mtimeMs: number,
): ClosedDaySegmentAggregate {
  const read = readSegment(segment, traceSummarySchema);
  const perName = new Map<
    string,
    { all: Map<number, number>; withoutTraceId: Map<number, number>; hasLinked: boolean }
  >();
  const folded = new Map<string, Set<string>>();

  for (const trace of read.records) {
    if (trace.stream === true) continue;
    let bucket = perName.get(trace.name);
    if (!bucket) {
      bucket = { all: new Map(), withoutTraceId: new Map(), hasLinked: false };
      perName.set(trace.name, bucket);
    }
    addDurationCount(bucket.all, trace.durationMs);
    if (trace.traceId === undefined) addDurationCount(bucket.withoutTraceId, trace.durationMs);
    else bucket.hasLinked = true;
    recordFoldedRoute(folded, trace);
  }

  const names = new Map<string, SegmentNameAggregate>();
  for (const [name, bucket] of perName) {
    const all = toSegmentHistogramAggregate(bucket.all);
    const withoutTraceId = bucket.hasLinked
      ? toSegmentHistogramAggregate(bucket.withoutTraceId)
      : all;
    names.set(name, { all, withoutTraceId });
  }

  return { size, mtimeMs, names, folded, malformedLines: read.malformedLines };
}

/** Drop cached entries for segments that are no longer present in `tracesDir`. */
export function pruneClosedDayAggregates(liveSegments: readonly TraceSegment[]): void {
  ensureAggregateCacheDir();
  if (closedDayAggregates.size === 0) return;
  const livePaths = new Set(liveSegments.map((segment) => segment.path));
  for (const path of closedDayAggregates.keys()) {
    if (!livePaths.has(path)) closedDayAggregates.delete(path);
  }
}

/**
 * Return the cached aggregate for a closed summary segment, computing and
 * caching it once per `(path, size, mtimeMs)`. Returns `null` when the segment
 * vanished before it could be stat'd.
 */
export function readClosedDayAggregate(segment: TraceSegment): ClosedDaySegmentAggregate | null {
  ensureAggregateCacheDir();
  let stat: { size: number; mtimeMs: number };
  try {
    const info = statSync(segment.path);
    stat = { size: info.size, mtimeMs: info.mtimeMs };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      closedDayAggregates.delete(segment.path);
      return null;
    }
    throw err;
  }

  const cached = closedDayAggregates.get(segment.path);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
    return cached;
  }

  const computed = buildClosedDayAggregate(segment, stat.size, stat.mtimeMs);
  closedDayAggregates.set(segment.path, computed);
  return computed;
}
