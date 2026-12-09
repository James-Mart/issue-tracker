import {
  traceMarkerSchema,
  traceSummarySchema,
  type TraceMarker,
  type TraceSource,
  type TraceSummary,
} from "../schemas/trace.js";
import {
  markerSegments,
  readSegment,
  summarySegments,
  traceDay,
  type TraceSegment,
} from "./trace-store.js";

/** How far before a slow marker its window reaches. */
export const MARKER_WINDOW_MS = 15_000;

export interface TraceListFilter {
  source?: TraceSource;
  /** Exact trace name, e.g. `issue story view`. */
  name?: string;
  /** Inclusive bounds on `startedAt`. */
  since?: Date;
  until?: Date;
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

function startMs(trace: TraceSummary): number {
  return Date.parse(trace.startedAt);
}

function markerCovers(marker: TraceMarker, trace: TraceSummary): boolean {
  if (marker.traceId !== undefined && (marker.traceId === trace.id || marker.traceId === trace.traceId)) {
    return true;
  }
  const at = Date.parse(marker.at);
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

/** Summary segments in the filter's source and day range, grouped by day, newest day first. */
function segmentsByDayNewestFirst(filter: TraceListFilter): TraceSegment[][] {
  const sinceDay = filter.since && traceDay(filter.since.toISOString());
  const untilDay = filter.until && traceDay(filter.until.toISOString());
  const byDay = new Map<string, TraceSegment[]>();
  for (const segment of summarySegments()) {
    if (filter.source && segment.source !== filter.source) continue;
    if (sinceDay && segment.day < sinceDay) continue;
    if (untilDay && segment.day > untilDay) continue;
    const bucket = byDay.get(segment.day);
    if (bucket) bucket.push(segment);
    else byDay.set(segment.day, [segment]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([, segments]) => segments);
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
    const start = startMs(trace);
    if (sinceMs !== undefined && start < sinceMs) return false;
    if (untilMs !== undefined && start > untilMs) return false;
    return !marked || marked.markers.some((marker) => markerCovers(marker, trace));
  };

  const traces: TraceSummary[] = [];
  for (const segments of segmentsByDayNewestFirst(filter)) {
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
