import {
  traceDetailSchema,
  traceMarkerSchema,
  traceSummarySchema,
  type TraceDetail,
  type TraceMarker,
  type TraceSource,
  type TraceSummary,
} from "../schemas/trace.js";
import {
  detailSegments,
  markerSegments,
  readSegment,
  summarySegments,
  traceDay,
  type SegmentRecords,
  type TraceSegment,
} from "./trace-store.js";

/** How far before a slow marker its window reaches. */
export const MARKER_WINDOW_MS = 15_000;

export const DAY_MS = 86_400_000;

export interface TraceSegmentFilter {
  source?: TraceSource;
  /** Inclusive bounds on `startedAt`. */
  since?: Date;
  until?: Date;
}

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

export interface TraceStatsFilter extends TraceSegmentFilter {
  /** Matches traces whose `sha` equals or starts with this prefix. */
  sha?: string;
}

export interface TraceNameStats {
  name: string;
  source: TraceSource;
  count: number;
  p50: number;
  p95: number;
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
    const read = readSegment(segment, traceMarkerSchema);
    markers.push(...read.records);
    malformedLines += read.malformedLines;
  }
  return { markers, malformedLines };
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
function matchingSummarySegments(filter: TraceSegmentFilter): TraceSegment[] {
  const sinceDay = filter.since && traceDay(filter.since.toISOString());
  const untilDay = filter.until && traceDay(filter.until.toISOString());
  return summarySegments().filter((segment) => {
    if (filter.source && segment.source !== filter.source) return false;
    if (sinceDay && segment.day < sinceDay) return false;
    if (untilDay && segment.day > untilDay) return false;
    return true;
  });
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

/**
 * One trace with its detail and covering slow markers: a single server or CLI
 * span, or a client interaction together with the server spans sharing its
 * `traceId`. Returns `null` when no trace matches `traceId`.
 */
export function showTrace(traceId: string): TraceShow | null {
  const allSummarySegments = summarySegments();
  const openedSummaries = new Map<string, SegmentRecords<TraceSummary>>();
  let malformedLines = 0;

  const loadSummary = (segment: TraceSegment): SegmentRecords<TraceSummary> => {
    const cached = openedSummaries.get(segment.path);
    if (cached) return cached;
    const read = readSegment(segment, traceSummarySchema);
    openedSummaries.set(segment.path, read);
    malformedLines += read.malformedLines;
    return read;
  };

  const primary = findPrimarySummary(traceId, allSummarySegments, loadSummary);
  if (!primary) return null;

  const serverSummaries =
    primary.source === "client"
      ? collectServerSpansForClient(primary, allSummarySegments, loadSummary)
      : [];

  const allTraces = [primary, ...serverSummaries];
  const { detailsById, malformedLines: detailMalformed } = readDetailsForTraces(allTraces);
  malformedLines += detailMalformed;

  const { markers: allMarkers, malformedLines: markerMalformed } = readMarkers();
  malformedLines += markerMalformed;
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
    malformedLines,
  };
}

/** Nearest-rank value at `percentile` (1..100) for an ascending non-empty sample array. */
function valueAtPercentile(sorted: readonly number[], percentile: number): number {
  const index = Math.ceil((percentile * sorted.length) / 100) - 1;
  return sorted[index];
}

/**
 * Per-(source, name) count, p50, and p95 latency stats across matching summary
 * segments, excluding stream-flagged records. Also collects per-route real
 * interaction names folded into `other` from summaries carrying non-empty
 * `attrs.route` and `attrs.foldedName`.
 */
export function traceStats(filter: TraceStatsFilter = {}): TraceStats {
  if (filter.sha !== undefined && filter.sha.trim() === "") {
    throw new Error("sha filter must not be empty");
  }
  const sinceMs = filter.since?.getTime();
  const untilMs = filter.until?.getTime();
  const durationsByKey = new Map<string, { name: string; source: TraceSource; durations: number[] }>();
  const foldedByRoute = new Map<string, Set<string>>();
  let malformedLines = 0;

  for (const segment of matchingSummarySegments(filter)) {
    const read = readSegment(segment, traceSummarySchema);
    malformedLines += read.malformedLines;
    for (const trace of read.records) {
      if (trace.stream === true) continue;
      if (!startedInRange(trace, sinceMs, untilMs)) continue;
      if (filter.sha !== undefined && (trace.sha === null || !trace.sha.startsWith(filter.sha))) {
        continue;
      }

      const key = `${trace.source}\0${trace.name}`;
      const bucket = durationsByKey.get(key);
      if (bucket) bucket.durations.push(trace.durationMs);
      else durationsByKey.set(key, { name: trace.name, source: trace.source, durations: [trace.durationMs] });

      const route = trace.attrs.route;
      const foldedName = trace.attrs.foldedName;
      if (
        typeof route === "string" &&
        route.length > 0 &&
        typeof foldedName === "string" &&
        foldedName.length > 0
      ) {
        const routeNames = foldedByRoute.get(route);
        if (routeNames) routeNames.add(foldedName);
        else foldedByRoute.set(route, new Set([foldedName]));
      }
    }
  }

  const names: TraceNameStats[] = [];
  for (const bucket of durationsByKey.values()) {
    bucket.durations.sort((a, b) => a - b);
    names.push({
      name: bucket.name,
      source: bucket.source,
      count: bucket.durations.length,
      p50: valueAtPercentile(bucket.durations, 50),
      p95: valueAtPercentile(bucket.durations, 95),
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

  const folded: TraceFoldedRoute[] = [...foldedByRoute.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([route, routeNames]) => ({
      route,
      names: [...routeNames].sort((a, b) => a.localeCompare(b)),
    }));

  return { names, folded, malformedLines };
}
