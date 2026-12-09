import {
  traceDetailSchema,
  traceSummarySchema,
  type TraceDetail,
  type TraceMarker,
  type TraceSource,
  type TraceSummary,
} from "../schemas/trace.js";
import {
  addDurationCount,
  mergeFoldedRoutes,
  percentilesFromHistogram,
  pruneClosedDayAggregates,
  readClosedDayAggregate,
  recordFoldedRoute,
  toHistogram,
  toSegmentHistogramAggregate,
  type ClosedDaySegmentAggregate,
  type SegmentHistogramAggregate,
} from "./closed-day-trace-aggregates.js";
import {
  DAY_MS,
  detailSegments,
  markerSegments,
  readSegment,
  readSegmentMarkers,
  summarySegments,
  traceDay,
  type SegmentRecords,
  type TraceSegment,
} from "./trace-store.js";
import { MARKER_WINDOW_MS } from "./trace-units.js";

export interface TraceSegmentFilter {
  source?: TraceSource;
  /** Inclusive bounds on `startedAt`. */
  since?: Date;
  until?: Date;
  /** Only traces without a `traceId` (e.g. server requests no interaction started). */
  withoutTraceId?: boolean;
}

/** How many traces a list read returns when its caller names no limit. */
export const DEFAULT_TRACE_LIST_LIMIT = 50;

export interface TraceListFilter extends TraceSegmentFilter {
  /** Exact trace name, e.g. `issue story view`. */
  name?: string;
  /** Only traces a slow marker names or whose window covers them. */
  marked?: boolean;
  limit: number;
}

export interface TraceList {
  /** Newest `startedAt` first. */
  traces: TraceSummary[];
  /** Lines skipped as malformed in the segments this read opened. */
  malformedLines: number;
}

export interface TraceWithDetail {
  summary: TraceSummary;
  detail: TraceDetail | null;
}

export interface TraceShow {
  trace: TraceWithDetail;
  /** Server spans sharing a client interaction's `traceId`, earliest `startedAt` first. */
  serverSpans: TraceWithDetail[];
  /** Slow markers covering the trace or any of its `serverSpans`, earliest `at` first. */
  markers: TraceMarker[];
  /** Lines skipped as malformed in the segments this read opened. */
  malformedLines: number;
}

export interface TraceMarkerEntry {
  marker: TraceMarker;
  /** The client interaction the marker attached to, or null when it named none or that trace is no longer stored. */
  interaction: TraceSummary | null;
}

export interface TraceMarkerList {
  /** Newest `marker.at` first. */
  markers: TraceMarkerEntry[];
  /** Lines skipped as malformed in the segments this read opened. */
  malformedLines: number;
}

export interface TraceStatsFilter extends TraceSegmentFilter {
  /** Matches traces whose `sha` equals or starts with this prefix. */
  sha?: string;
}

export interface TraceTrendPoint {
  day: string;
  p50: number;
  p95: number;
}

export interface TraceNameStats {
  name: string;
  source: TraceSource;
  count: number;
  p50: number;
  p95: number;
  /** Per-UTC-day percentiles in ascending `day` order (`YYYY-MM-DD`). */
  trend: TraceTrendPoint[];
}

export interface TraceFoldedRoute {
  route: string;
  /** Distinct real interaction names folded into `other` on `route`, sorted ascending. */
  names: string[];
}

export interface TraceStats {
  /** Per-(source, name) latency stats, slowest `p95` first. */
  names: TraceNameStats[];
  /** Per-route interaction names folded into `other`, sorted by `route`. */
  folded: TraceFoldedRoute[];
  /** Lines skipped as malformed in the segments this read opened. */
  malformedLines: number;
}

function startMs(trace: TraceSummary): number {
  return Date.parse(trace.startedAt);
}

function startedInRange(
  trace: TraceSummary,
  sinceMs: number | undefined,
  untilMs: number | undefined,
): boolean {
  const start = startMs(trace);
  if (sinceMs !== undefined && start < sinceMs) return false;
  if (untilMs !== undefined && start > untilMs) return false;
  return true;
}

function markerAtMs(marker: TraceMarker): number {
  return Date.parse(marker.at);
}

function markerCovers(marker: TraceMarker, trace: TraceSummary): boolean {
  if (marker.traceId !== undefined && (marker.traceId === trace.id || marker.traceId === trace.traceId)) {
    return true;
  }
  const at = markerAtMs(marker);
  const start = startMs(trace);
  return start <= at && start + trace.durationMs >= at - MARKER_WINDOW_MS;
}

function readMarkers(): { markers: TraceMarker[]; malformedLines: number } {
  const markers: TraceMarker[] = [];
  let malformedLines = 0;
  for (const segment of markerSegments()) {
    const read = readSegmentMarkers(segment);
    markers.push(...read.records);
    malformedLines += read.malformedLines;
  }
  return { markers, malformedLines };
}

/** Return the client-placed slow marker with `id`, or `undefined` if it is not stored. */
export function findClientMarker(id: string): TraceMarker | undefined {
  const segments = markerSegments()
    .filter((segment) => segment.source === "client")
    .sort((a, b) => b.day.localeCompare(a.day));
  for (const segment of segments) {
    const marker = readSegmentMarkers(segment).records.find((record) => record.id === id);
    if (marker) return marker;
  }
  return undefined;
}

function groupSegmentsByDayNewestFirst(segments: TraceSegment[]): TraceSegment[][] {
  const byDay = new Map<string, TraceSegment[]>();
  for (const segment of segments) {
    const bucket = byDay.get(segment.day);
    if (bucket) bucket.push(segment);
    else byDay.set(segment.day, [segment]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([, daySegments]) => daySegments);
}

/** Summary segments in the filter's source and day range. */
function filterSummarySegments(
  segments: readonly TraceSegment[],
  filter: TraceSegmentFilter,
): TraceSegment[] {
  const sinceDay = filter.since && traceDay(filter.since.toISOString());
  const untilDay = filter.until && traceDay(filter.until.toISOString());
  return segments.filter((segment) => {
    if (filter.source && segment.source !== filter.source) return false;
    if (sinceDay && segment.day < sinceDay) return false;
    if (untilDay && segment.day > untilDay) return false;
    return true;
  });
}

function matchingSummarySegments(filter: TraceSegmentFilter): TraceSegment[] {
  return filterSummarySegments(summarySegments(), filter);
}

/**
 * Trace summaries matching `filter`, newest first. A segment holds the traces
 * that started on its day, so reading stops at the first day that brings the
 * match count to `limit`.
 */
export function listTraces(filter: TraceListFilter): TraceList {
  const marked = filter.marked ? readMarkers() : undefined;
  let malformedLines = marked?.malformedLines ?? 0;
  const sinceMs = filter.since?.getTime();
  const untilMs = filter.until?.getTime();
  const matches = (trace: TraceSummary): boolean => {
    if (filter.withoutTraceId && trace.traceId !== undefined) return false;
    if (filter.name !== undefined && trace.name !== filter.name) return false;
    if (!startedInRange(trace, sinceMs, untilMs)) return false;
    return !marked || marked.markers.some((marker) => markerCovers(marker, trace));
  };

  const traces: TraceSummary[] = [];
  for (const segments of groupSegmentsByDayNewestFirst(matchingSummarySegments(filter))) {
    for (const segment of segments) {
      const read = readSegment(segment, traceSummarySchema);
      malformedLines += read.malformedLines;
      traces.push(...read.records.filter(matches));
    }
    if (traces.length >= filter.limit) break;
  }
  traces.sort((a, b) => startMs(b) - startMs(a));
  return { traces: traces.slice(0, filter.limit), malformedLines };
}

function readDetailsForTraces(
  traces: TraceSummary[],
): { detailsById: Map<string, TraceDetail>; malformedLines: number } {
  const wantedIds = new Set(traces.map((trace) => trace.id));
  const neededKeys = new Set(
    traces.map((trace) => `${trace.source}:${traceDay(trace.startedAt)}`),
  );
  const detailsById = new Map<string, TraceDetail>();
  let malformedLines = 0;
  for (const segment of detailSegments()) {
    if (!neededKeys.has(`${segment.source}:${segment.day}`)) continue;
    const read = readSegment(segment, traceDetailSchema);
    malformedLines += read.malformedLines;
    for (const record of read.records) {
      if (wantedIds.has(record.id)) detailsById.set(record.id, record);
    }
  }
  return { detailsById, malformedLines };
}

/** Exact `id` match wins; otherwise the newest client interaction carrying `traceId`. */
function findPrimarySummary(
  traceId: string,
  segments: TraceSegment[],
  loadSummary: (segment: TraceSegment) => SegmentRecords<TraceSummary>,
): TraceSummary | undefined {
  for (const daySegments of groupSegmentsByDayNewestFirst(segments)) {
    let clientByTraceId: TraceSummary | undefined;
    for (const segment of daySegments) {
      for (const record of loadSummary(segment).records) {
        if (record.id === traceId) return record;
        if (!clientByTraceId && record.source === "client" && record.traceId === traceId) {
          clientByTraceId = record;
        }
      }
    }
    if (clientByTraceId) return clientByTraceId;
  }
  return undefined;
}

/** Server spans sharing a client interaction's `traceId`, earliest `startedAt` first. */
function collectServerSpansForClient(
  primary: TraceSummary,
  segments: TraceSegment[],
  loadSummary: (segment: TraceSegment) => SegmentRecords<TraceSummary>,
): TraceSummary[] {
  const sharedTraceIds = new Set<string>([primary.id]);
  if (primary.traceId !== undefined) sharedTraceIds.add(primary.traceId);
  const primaryStart = startMs(primary);
  const minServerDay = traceDay(new Date(primaryStart - DAY_MS).toISOString());
  const maxServerDay = traceDay(new Date(primaryStart + primary.durationMs + DAY_MS).toISOString());
  const serverSummaries: TraceSummary[] = [];
  for (const segment of segments) {
    if (segment.source !== "server") continue;
    if (segment.day < minServerDay || segment.day > maxServerDay) continue;
    for (const record of loadSummary(segment).records) {
      if (record.traceId !== undefined && sharedTraceIds.has(record.traceId)) {
        serverSummaries.push(record);
      }
    }
  }
  return serverSummaries.sort((a, b) => startMs(a) - startMs(b));
}

function createSummaryLoader(): {
  loadSummary: (segment: TraceSegment) => SegmentRecords<TraceSummary>;
  malformedLines: () => number;
} {
  const opened = new Map<string, SegmentRecords<TraceSummary>>();
  let malformedLines = 0;
  return {
    loadSummary(segment) {
      const cached = opened.get(segment.path);
      if (cached) return cached;
      const read = readSegment(segment, traceSummarySchema);
      opened.set(segment.path, read);
      malformedLines += read.malformedLines;
      return read;
    },
    malformedLines: () => malformedLines,
  };
}

/**
 * One trace with its detail and covering slow markers: a single server or CLI
 * span, or a client interaction together with the server spans sharing its
 * `traceId`. Returns `null` when no trace matches `traceId`.
 */
export function showTrace(traceId: string): TraceShow | null {
  const allSummarySegments = summarySegments();
  const summaries = createSummaryLoader();

  const primary = findPrimarySummary(traceId, allSummarySegments, summaries.loadSummary);
  if (!primary) return null;

  const serverSummaries =
    primary.source === "client"
      ? collectServerSpansForClient(primary, allSummarySegments, summaries.loadSummary)
      : [];

  const allTraces = [primary, ...serverSummaries];
  const { detailsById, malformedLines: detailMalformed } = readDetailsForTraces(allTraces);

  const { markers: allMarkers, malformedLines: markerMalformed } = readMarkers();
  const markers = allMarkers
    .filter((marker) => allTraces.some((trace) => markerCovers(marker, trace)))
    .sort((a, b) => markerAtMs(a) - markerAtMs(b));

  const withDetail = (summary: TraceSummary): TraceWithDetail => ({
    summary,
    detail: detailsById.get(summary.id) ?? null,
  });

  return {
    trace: withDetail(primary),
    serverSpans: serverSummaries.map(withDetail),
    markers,
    malformedLines: summaries.malformedLines() + detailMalformed + markerMalformed,
  };
}

/**
 * Every stored slow marker, newest `at` first, paired with the client
 * interaction its `traceId` names when that summary is still in the store.
 */
export function listTraceMarkers(): TraceMarkerList {
  const { markers, malformedLines: markerMalformed } = readMarkers();
  markers.sort((a, b) => markerAtMs(b) - markerAtMs(a) || a.id.localeCompare(b.id));

  const clientSegments = matchingSummarySegments({ source: "client" });
  const summaries = createSummaryLoader();
  const interactionsById = new Map<string, TraceSummary | null>();
  for (const marker of markers) {
    if (marker.traceId === undefined || interactionsById.has(marker.traceId)) continue;
    interactionsById.set(
      marker.traceId,
      findPrimarySummary(marker.traceId, clientSegments, summaries.loadSummary) ?? null,
    );
  }

  return {
    markers: markers.map((marker) => ({
      marker,
      interaction:
        marker.traceId === undefined ? null : (interactionsById.get(marker.traceId) ?? null),
    })),
    malformedLines: markerMalformed + summaries.malformedLines(),
  };
}

function coversWholeDay(
  day: string,
  sinceMs: number | undefined,
  untilMs: number | undefined,
): boolean {
  const dayStartMs = Date.parse(`${day}T00:00:00.000Z`);
  const dayEndMs = dayStartMs + DAY_MS - 1;
  if (sinceMs !== undefined && sinceMs > dayStartMs) return false;
  if (untilMs !== undefined && untilMs < dayEndMs) return false;
  return true;
}

interface StatsAccumulator {
  durationCountsFor: (source: TraceSource, name: string) => Map<number, number>;
  recordDayTrend: (source: TraceSource, name: string, point: TraceTrendPoint) => void;
  foldedByRoute: Map<string, Set<string>>;
  malformedLines: number;
  sinceMs: number | undefined;
  untilMs: number | undefined;
}

function ingestNameDayAggregate(
  source: TraceSource,
  name: string,
  day: string,
  selected: SegmentHistogramAggregate,
  acc: StatsAccumulator,
): void {
  if (!selected.percentiles) return;
  const counts = acc.durationCountsFor(source, name);
  for (const [duration, count] of selected.histogram.entries) {
    addDurationCount(counts, duration, count);
  }
  acc.recordDayTrend(source, name, {
    day,
    p50: selected.percentiles.p50,
    p95: selected.percentiles.p95,
  });
}

function ingestClosedDayAggregate(
  segment: TraceSegment,
  aggregate: ClosedDaySegmentAggregate,
  filter: TraceStatsFilter,
  acc: StatsAccumulator,
): void {
  acc.malformedLines += aggregate.malformedLines;
  for (const [name, nameAgg] of aggregate.names) {
    const selected = filter.withoutTraceId ? nameAgg.withoutTraceId : nameAgg.all;
    ingestNameDayAggregate(segment.source, name, segment.day, selected, acc);
  }
  mergeFoldedRoutes(acc.foldedByRoute, aggregate.folded);
}

function ingestSegmentByScan(
  segment: TraceSegment,
  filter: TraceStatsFilter,
  acc: StatsAccumulator,
): void {
  const read = readSegment(segment, traceSummarySchema);
  acc.malformedLines += read.malformedLines;
  const dayCountsByName = new Map<string, Map<number, number>>();
  for (const trace of read.records) {
    if (trace.stream === true) continue;
    if (filter.withoutTraceId && trace.traceId !== undefined) continue;
    if (!startedInRange(trace, acc.sinceMs, acc.untilMs)) continue;
    if (filter.sha !== undefined && (trace.sha === null || !trace.sha.startsWith(filter.sha))) {
      continue;
    }
    let dayCounts = dayCountsByName.get(trace.name);
    if (!dayCounts) {
      dayCounts = new Map();
      dayCountsByName.set(trace.name, dayCounts);
    }
    addDurationCount(dayCounts, trace.durationMs);
    recordFoldedRoute(acc.foldedByRoute, trace);
  }
  for (const [name, dayCounts] of dayCountsByName) {
    ingestNameDayAggregate(
      segment.source,
      name,
      segment.day,
      toSegmentHistogramAggregate(dayCounts),
      acc,
    );
  }
}

/**
 * Per-(source, name) count, p50, p95, and per-UTC-day trend across matching
 * summary segments, excluding stream-flagged records. Closed-day segments
 * (`day < today` UTC) covered fully by the range are aggregated once and reused
 * across reads. Also collects per-route real interaction names folded into
 * `other` from summaries carrying non-empty `attrs.route` and `attrs.foldedName`.
 */
export function traceStats(filter: TraceStatsFilter = {}): TraceStats {
  if (filter.sha !== undefined && filter.sha.trim() === "") {
    throw new Error("sha filter must not be empty");
  }
  const todayUtc = traceDay(new Date().toISOString());
  const statsBySourceAndName = new Map<
    string,
    {
      name: string;
      source: TraceSource;
      counts: Map<number, number>;
      trend: TraceTrendPoint[];
    }
  >();
  const entryFor = (source: TraceSource, name: string) => {
    const key = `${source}\0${name}`;
    let entry = statsBySourceAndName.get(key);
    if (!entry) {
      entry = { name, source, counts: new Map(), trend: [] };
      statsBySourceAndName.set(key, entry);
    }
    return entry;
  };
  const acc: StatsAccumulator = {
    durationCountsFor(source, name) {
      return entryFor(source, name).counts;
    },
    recordDayTrend(source, name, point) {
      entryFor(source, name).trend.push(point);
    },
    foldedByRoute: new Map(),
    malformedLines: 0,
    sinceMs: filter.since?.getTime(),
    untilMs: filter.until?.getTime(),
  };

  const allSummary = summarySegments();
  pruneClosedDayAggregates(allSummary);

  const orderedSegments = filterSummarySegments(allSummary, filter).sort((a, b) =>
    a.day.localeCompare(b.day),
  );
  for (const segment of orderedSegments) {
    const canReuseAggregate =
      filter.sha === undefined &&
      segment.day < todayUtc &&
      coversWholeDay(segment.day, acc.sinceMs, acc.untilMs);

    if (canReuseAggregate) {
      const aggregate = readClosedDayAggregate(segment);
      if (aggregate) ingestClosedDayAggregate(segment, aggregate, filter, acc);
    } else {
      ingestSegmentByScan(segment, filter, acc);
    }
  }

  const names: TraceNameStats[] = [];
  for (const entry of statsBySourceAndName.values()) {
    const histogram = toHistogram(entry.counts);
    const { p50, p95 } = percentilesFromHistogram(histogram);
    names.push({
      name: entry.name,
      source: entry.source,
      count: histogram.totalCount,
      p50,
      p95,
      trend: entry.trend,
    });
  }
  names.sort(
    (a, b) =>
      b.p95 - a.p95 ||
      b.p50 - a.p50 ||
      b.count - a.count ||
      a.source.localeCompare(b.source) ||
      a.name.localeCompare(b.name),
  );

  const folded: TraceFoldedRoute[] = [...acc.foldedByRoute.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([route, routeNames]) => ({
      route,
      names: [...routeNames].sort((a, b) => a.localeCompare(b)),
    }));

  return { names, folded, malformedLines: acc.malformedLines };
}
