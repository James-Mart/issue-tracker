import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { z } from "zod";
import { tracesDir } from "../config.js";
import {
  TRACE_SOURCES,
  traceDetailSchema,
  traceMarkerSchema,
  traceSummarySchema,
  type TraceDetail,
  type TraceMarker,
  type TraceSource,
  type TraceSummary,
} from "../schemas/trace.js";

export const DAY_MS = 86_400_000;

const SEGMENT_KINDS = ["summaries", "details", "markers"] as const;

/** Record kinds live in separate segments so retention can age each on its own clock. */
export type SegmentKind = (typeof SEGMENT_KINDS)[number];

/** One file of `traces/<kind>/<source>-<YYYY-MM-DD>.jsonl`: one source's records of one kind for one UTC day. */
export interface TraceSegment {
  kind: SegmentKind;
  source: TraceSource;
  day: string;
  path: string;
}

export interface SegmentRecords<T> {
  records: T[];
  malformedLines: number;
}

const SEGMENT_FILE = new RegExp(`^(${TRACE_SOURCES.join("|")})-(\\d{4}-\\d{2}-\\d{2})\\.jsonl$`);

/** UTC day of an ISO timestamp; trace schemas admit only `Z` timestamps. */
export function traceDay(isoTime: string): string {
  return isoTime.slice(0, 10);
}

function segmentPath(kind: SegmentKind, source: TraceSource, day: string): string {
  return join(tracesDir, kind, `${source}-${day}.jsonl`);
}

/**
 * Append `record` as one line in a single append call. Writers take no lock:
 * the server and many CLI processes append to the same segment concurrently.
 */
function appendRecord(kind: SegmentKind, source: TraceSource, day: string, record: unknown): void {
  const path = segmentPath(kind, source, day);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify(record)}\n`);
}

/** Append a trace summary to its source's segment for the day it started. */
export function appendTraceSummary(summary: TraceSummary): void {
  const record = traceSummarySchema.parse(summary);
  appendRecord("summaries", record.source, traceDay(record.startedAt), record);
}

/** Append full span detail for a trace to its source's detail segment for the day it started. */
export function appendTraceDetail(
  source: TraceSource,
  startedAt: string,
  detail: TraceDetail,
): void {
  const record = traceDetailSchema.parse(detail);
  appendRecord("details", source, traceDay(startedAt), record);
}

/** Append a slow marker to its source's marker segment for the day it was placed. */
export function appendTraceMarker(source: TraceSource, marker: TraceMarker): void {
  const record = traceMarkerSchema.parse(marker);
  appendRecord("markers", source, traceDay(record.at), record);
}

function listSegments(kind: SegmentKind): TraceSegment[] {
  const dir = join(tracesDir, kind);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (err) {
    // `traces/<kind>/` appears with the first record of that kind.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const segments: TraceSegment[] = [];
  for (const name of names) {
    const match = SEGMENT_FILE.exec(name);
    if (!match) continue;
    segments.push({ kind, source: match[1] as TraceSource, day: match[2], path: join(dir, name) });
  }
  return segments;
}

export function summarySegments(): TraceSegment[] {
  return listSegments("summaries");
}

export function detailSegments(): TraceSegment[] {
  return listSegments("details");
}

export function markerSegments(): TraceSegment[] {
  return listSegments("markers");
}

/** Every trace segment across summaries, details, and markers. */
export function allSegments(): TraceSegment[] {
  return SEGMENT_KINDS.flatMap(listSegments);
}

/** Parse a segment's lines, skipping and counting each line that is not a valid record. */
export function readSegment<T>(segment: TraceSegment, schema: z.ZodType<T>): SegmentRecords<T> {
  let text: string;
  try {
    text = readFileSync(segment.path, "utf8");
  } catch (err) {
    // Retention deletes whole segments, so one listed a moment ago may be gone.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { records: [], malformedLines: 0 };
    throw err;
  }
  const records: T[] = [];
  let malformedLines = 0;
  for (const line of text.split("\n")) {
    if (line === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      malformedLines += 1;
      continue;
    }
    const parsed = schema.safeParse(value);
    if (parsed.success) records.push(parsed.data);
    else malformedLines += 1;
  }
  return { records, malformedLines };
}

/**
 * A marker segment's markers, each as its last record states it: saving a
 * note appends the marker again, and every record of a marker lands in the
 * segment of the day it was placed.
 */
export function readSegmentMarkers(segment: TraceSegment): SegmentRecords<TraceMarker> {
  const read = readSegment(segment, traceMarkerSchema);
  const markersById = new Map<string, TraceMarker>();
  for (const marker of read.records) markersById.set(marker.id, marker);
  return { records: [...markersById.values()], malformedLines: read.malformedLines };
}
