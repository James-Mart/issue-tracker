import { statSync, unlinkSync } from "node:fs";
import { loadAdmittedInteractionNames } from "./admitted-interaction-names.js";
import {
  allSegments,
  DAY_MS,
  traceDay,
  type SegmentKind,
  type TraceSegment,
} from "./trace-store.js";

/** Summaries and markers older than this many UTC days are deleted. */
export const SUMMARY_RETENTION_DAYS = 30;
/** Full span details older than this many UTC days are deleted. */
export const DETAIL_RETENTION_DAYS = 3;
/** Cap on total bytes across `traces/` segments (200 MiB). */
export const TRACE_RETENTION_MAX_BYTES = 200 * 1024 * 1024;
/** Cadence for scheduled trace retention while the server runs. */
export const TRACE_RETENTION_INTERVAL_MS = DAY_MS;

export interface TraceRetentionOptions {
  /** Reference instant for age cutoffs; defaults to `new Date()`. */
  now?: Date;
  /** Byte cap enforced after age expiry; defaults to `TRACE_RETENTION_MAX_BYTES`. */
  maxBytes?: number;
}

export interface TraceRetentionResult {
  deletedPaths: string[];
  remainingBytes: number;
}

interface SizedSegment extends TraceSegment {
  size: number;
}

/** When segments share the same UTC day, shed bulkier shorter-lived kinds first. */
const KIND_EVICTION_ORDER: Record<SegmentKind, number> = {
  details: 0,
  summaries: 1,
  markers: 2,
};

let retentionTimer: ReturnType<typeof setInterval> | null = null;

function cutoffDay(now: Date, maxAgeDays: number): string {
  return traceDay(new Date(now.getTime() - maxAgeDays * DAY_MS).toISOString());
}

/**
 * Run an fs operation on a listed segment, returning `fallback` when the file
 * vanished after `allSegments()` listed it (e.g. a concurrent pass or external
 * removal while writers and readers operate without locks).
 */
function ifSegmentPresent<T>(op: () => T, fallback: T): T {
  try {
    return op();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
}

function unlinkSegment(path: string): boolean {
  return ifSegmentPresent(() => {
    unlinkSync(path);
    return true;
  }, false);
}

/**
 * Enforce trace retention by deleting whole segments — never rewriting one:
 * summaries and markers older than 30 days, details older than 3 days, then
 * the oldest remaining segments until `traces/` is under 200 MB.
 */
export function enforceTraceRetention(
  options: TraceRetentionOptions = {},
): TraceRetentionResult {
  const now = options.now ?? new Date();
  const maxBytes = options.maxBytes ?? TRACE_RETENTION_MAX_BYTES;
  const summaryCutoff = cutoffDay(now, SUMMARY_RETENTION_DAYS);
  const cutoffs: Record<SegmentKind, string> = {
    summaries: summaryCutoff,
    markers: summaryCutoff,
    details: cutoffDay(now, DETAIL_RETENTION_DAYS),
  };

  const deletedPaths: string[] = [];
  const surviving: SizedSegment[] = [];
  let totalBytes = 0;

  for (const segment of allSegments()) {
    if (segment.day < cutoffs[segment.kind]) {
      if (unlinkSegment(segment.path)) deletedPaths.push(segment.path);
      continue;
    }
    const size = ifSegmentPresent(() => statSync(segment.path).size, null);
    // Already removed after listing; nothing left to count or evict.
    if (size === null) continue;
    surviving.push({ ...segment, size });
    totalBytes += size;
  }

  if (totalBytes >= maxBytes) {
    surviving.sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        KIND_EVICTION_ORDER[a.kind] - KIND_EVICTION_ORDER[b.kind] ||
        a.source.localeCompare(b.source),
    );
    for (const segment of surviving) {
      if (totalBytes < maxBytes) break;
      if (unlinkSegment(segment.path)) deletedPaths.push(segment.path);
      totalBytes -= segment.size;
    }
  }

  return { deletedPaths, remainingBytes: totalBytes };
}

/** A deleted client summary can drop a name that still holds one of a route's slots. */
function deletedClientSummary(path: string): boolean {
  return /[/\\]summaries[/\\]client-\d{4}-\d{2}-\d{2}\.jsonl$/.test(path);
}

function reloadAdmittedNames(): void {
  try {
    loadAdmittedInteractionNames();
  } catch (err) {
    // A segment that cannot be read must not take the server down. The next
    // batch loads the set again.
    console.error("admitted interaction names failed to load:", err);
  }
}

/**
 * Boot always rebuilds admitted names so the first recorded batch does not
 * scan the store. A later pass rebuilds only when a client summary segment
 * was deleted, or the pass failed after it may have deleted one. Deleting
 * details, markers, or other sources leaves the admitted names unchanged.
 */
function runScheduledRetention(reason: "boot" | "interval"): void {
  let reloadNames = reason === "boot";
  try {
    const { deletedPaths } = enforceTraceRetention();
    if (deletedPaths.some(deletedClientSummary)) reloadNames = true;
  } catch (err) {
    // A retention failure must not take the server down with it.
    console.error("trace retention failed:", err);
    reloadNames = true;
  }
  if (reloadNames) reloadAdmittedNames();
}

function stopTraceRetention(): void {
  if (!retentionTimer) return;
  clearInterval(retentionTimer);
  retentionTimer = null;
}

/**
 * Enforce trace retention once at server boot and daily thereafter. Calling
 * again while the daily timer is active is a no-op. Returns a stop callback.
 */
export function startTraceRetention(): () => void {
  if (retentionTimer) return stopTraceRetention;
  runScheduledRetention("boot");
  retentionTimer = setInterval(() => runScheduledRetention("interval"), TRACE_RETENTION_INTERVAL_MS);
  retentionTimer.unref();
  return stopTraceRetention;
}
