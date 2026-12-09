import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { NextFunction, Request, Response } from "express";
import { trackRoutePattern } from "../middleware/route-pattern.js";
import type { TraceDetail, TraceSummary } from "../schemas/trace.js";
import { appGitSha } from "./app-git-sha.js";
import { onBrokerRestart, type BrokerRestartInfo } from "./spawn-broker.js";
import { installOperationCounters, runMetered, TraceMeter } from "./trace-meter.js";
import { MARKER_WINDOW_MS, recordedMs } from "./trace-units.js";
import { appendTraceDetail, appendTraceSummary } from "./trace-store.js";

/** Requests longer than this keep full span detail in addition to their summary. */
export const REQUEST_DETAIL_THRESHOLD_MS = 100;

const TRACE_ID_HEADER = "x-trace-id";
const LOOP_DELAY_SAMPLE_INTERVAL_MS = 20;
/** One poll accepts a waiting connection; the next reads its request. */
const POLLS_TO_REACH_PENDING_REQUEST = 2;

interface OpenSpan {
  id: string;
  startedAtMs: number;
  meter: TraceMeter;
  /** A response known to be long-lived when it opened. */
  stream: boolean;
  /** Longest event-loop delay sampled so far. */
  loopDelayMs: number;
  brokerRestarts: BrokerRestartInfo[];
}

interface SpanOutcome {
  /** Method and route pattern, e.g. `GET /api/projects/:projectId/worktrees`. */
  name: string;
  path: string;
  /** Null when the connection closed before a response started. */
  status: number | null;
  traceId?: string;
  stream: boolean;
}

/** Span detail of a finished request that the trace store does not hold. */
interface UnstoredDetail {
  /** The request's `startedAt`, which names the detail segment it belongs in. */
  startedAt: string;
  detail: TraceDetail;
  endedAtMs: number;
}

interface LoopDelaySample {
  /** `performance.now()` of the sampler tick. */
  at: number;
  /** How late the tick ran. */
  delayMs: number;
  /** The event loop's cumulative idle time at the tick. */
  loopIdleMs: number;
  /** The event loop's iteration count at the tick, or at the latest request that waited through it. */
  loopCount: number;
}

const inFlight = new Set<OpenSpan>();
/** Broker restarts that happened with no request in flight, for the next request's span. */
const unclaimedBrokerRestarts: BrokerRestartInfo[] = [];
/** Oldest end first. */
const unstoredDetail: UnstoredDetail[] = [];
/** The sampler's latest tick; null in a process that does not sample event-loop delay. */
let loopDelaySample: LoopDelaySample | null = null;

/** How late the tick after `sample` already is at `now`. */
function overdueMs(sample: LoopDelaySample, now: number): number {
  return Math.max(0, now - sample.at - LOOP_DELAY_SAMPLE_INTERVAL_MS);
}

function startLoopDelaySampler(): void {
  const sampleAt = (now: number, delayMs: number): LoopDelaySample => ({
    at: now,
    delayMs,
    loopCount: performance.nodeTiming.uvMetricsInfo.loopCount,
    loopIdleMs: performance.nodeTiming.idleTime,
  });
  let latest = sampleAt(performance.now(), 0);
  loopDelaySample = latest;
  setInterval(() => {
    const now = performance.now();
    latest = sampleAt(now, overdueMs(latest, now));
    loopDelaySample = latest;
    for (const span of inFlight) {
      span.loopDelayMs = Math.max(span.loopDelayMs, latest.delayMs);
    }
  }, LOOP_DELAY_SAMPLE_INTERVAL_MS).unref();
}

function noteBrokerRestart(restart: BrokerRestartInfo): void {
  const requests = [...inFlight].filter((span) => !span.stream);
  if (requests.length === 0) unclaimedBrokerRestarts.push(restart);
  for (const span of requests) span.brokerRestarts.push(restart);
}

/**
 * Start the process-wide instruments server spans read: file-operation and
 * launch counters, the event-loop delay sampler, and broker restart notices.
 * Spans of a process that never calls this count only broker launches and
 * report no event-loop delay.
 */
export function startRequestSpanInstruments(): void {
  installOperationCounters();
  onBrokerRestart(noteBrokerRestart);
  startLoopDelaySampler();
}

/**
 * Claim, for a request opening now, the delay it waited through before the
 * server reached it: the latest tick's, when the loop has since gone straight
 * to requests that were already pending, this one among them, without idling.
 * A claim moves the sample's loop count up to this request, so the pending
 * request behind it can claim the delay in turn.
 */
function claimDelayWaitedThroughMs(): number {
  const sample = loopDelaySample;
  if (!sample) return 0;
  const { idleTime, uvMetricsInfo } = performance.nodeTiming;
  const wasPending =
    idleTime === sample.loopIdleMs &&
    uvMetricsInfo.loopCount - sample.loopCount <= POLLS_TO_REACH_PENDING_REQUEST;
  if (!wasPending) return 0;
  sample.loopCount = uvMetricsInfo.loopCount;
  return sample.delayMs;
}

function openSpan(stream: boolean): OpenSpan {
  const span: OpenSpan = {
    id: randomUUID(),
    startedAtMs: Date.now(),
    meter: new TraceMeter(),
    stream,
    loopDelayMs: claimDelayWaitedThroughMs(),
    brokerRestarts: stream ? [] : unclaimedBrokerRestarts.splice(0),
  };
  inFlight.add(span);
  return span;
}

function dropExpiredDetail(now: number): void {
  const firstHeld = unstoredDetail.findIndex((held) => held.endedAtMs >= now - MARKER_WINDOW_MS);
  unstoredDetail.splice(0, firstHeld === -1 ? unstoredDetail.length : firstHeld);
}

/**
 * Write to the trace store the detail of each request that finished at or
 * after `sinceMs` (epoch milliseconds) too quickly to have kept it. The
 * server holds that detail for 15 s so a slow marker placed after the
 * request can still keep it.
 */
export function storeRecentDetail(sinceMs: number): void {
  dropExpiredDetail(Date.now());
  const firstKept = unstoredDetail.findIndex((held) => held.endedAtMs >= sinceMs);
  if (firstKept === -1) return;
  for (const { startedAt, detail } of unstoredDetail.splice(firstKept)) {
    appendTraceDetail("server", startedAt, detail);
  }
}

/** Write the span's summary, and send its detail to the trace store or the 15 s hold. */
function recordSpan(span: OpenSpan, outcome: SpanOutcome): void {
  const { meter } = span;
  const endedAt = performance.now();
  const endedAtMs = Date.now();
  inFlight.delete(span);
  meter.closed = true;
  const durationMs = recordedMs(endedAt - meter.originMs);
  const startedAt = new Date(span.startedAtMs).toISOString();
  const memory = process.memoryUsage();
  const summary: TraceSummary = {
    id: span.id,
    source: "server",
    name: outcome.name,
    startedAt,
    durationMs,
    state: outcome.status !== null && outcome.status < 400 ? "ok" : "error",
    sha: appGitSha(),
    ...(outcome.traceId !== undefined && { traceId: outcome.traceId }),
    ...(outcome.stream && { stream: true }),
    attrs: {
      status: outcome.status,
      path: outcome.path,
      launches: meter.launches,
      launchBlockMs: meter.launchBlockMs,
      fileOps: meter.fileOps,
      eventLoopDelayMs:
        loopDelaySample &&
        recordedMs(Math.max(span.loopDelayMs, overdueMs(loopDelaySample, endedAt))),
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
      storeSize: meter.storeSize,
      ...(span.brokerRestarts.length > 0 && { brokerRestarts: span.brokerRestarts }),
    },
  };
  const detail: TraceDetail = { id: span.id, spans: meter.timeline() };
  const keepsDetail = durationMs > REQUEST_DETAIL_THRESHOLD_MS;
  if (!keepsDetail) {
    dropExpiredDetail(endedAtMs);
    unstoredDetail.push({ startedAt, detail, endedAtMs });
  }
  try {
    appendTraceSummary(summary);
    if (keepsDetail) appendTraceDetail("server", startedAt, detail);
  } catch (err) {
    // A trace that cannot be written must not take the server down with it.
    console.error("server span not recorded:", err);
  }
}

/**
 * Express middleware that writes one server span per request when its
 * response closes, and attributes the file operations and launches the
 * request causes to it. A `text/event-stream` response is recorded as a
 * stream.
 */
export function recordRequestSpan(req: Request, res: Response, next: NextFunction): void {
  const span = openSpan(false);
  const path = req.originalUrl.split("?")[0];
  const routePattern = trackRoutePattern(req);
  res.once("close", () => {
    recordSpan(span, {
      name: `${req.method} ${routePattern() ?? "(no route)"}`,
      path,
      status: res.headersSent ? res.statusCode : null,
      traceId: req.get(TRACE_ID_HEADER) || undefined,
      stream: String(res.getHeader("content-type") ?? "").startsWith("text/event-stream"),
    });
  });
  runMetered(span.meter, next);
}

/**
 * Open a span for a long-lived connection that Express does not route, such
 * as a WebSocket. Call the returned function when the connection closes to
 * record it, flagged as a stream.
 */
export function openStreamSpan(name: string, path: string, status: number): () => void {
  const span = openSpan(true);
  return () => recordSpan(span, { name, path, status, stream: true });
}
