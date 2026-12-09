import type {
  INTERACTION_STATES,
  TraceDetailSpan,
  TraceSummary,
} from "@server/schemas/trace";
import type { TraceShow } from "@server/services/trace-read";
import { formatOffsetMs } from "./format";
import { interactionNextPaintMs } from "./trace-attrs";

const MIN_TRACK_WIDTH_PX = 240;
/** The scale a long trace keeps: its track grows past the panel and scrolls instead of shrinking further. */
const MIN_PX_PER_SECOND = 32;
const MIN_PX_PER_TICK = 60;

/** A moment on the axis. `position` is its fraction of the axis width. */
export interface AxisPoint {
  atMs: number;
  position: number;
}

/** A stretch of the axis. `start` and `width` are fractions of the axis width. */
export interface AxisInterval {
  startMs: number;
  durationMs: number;
  start: number;
  width: number;
}

export interface AxisTick {
  atMs: number;
  position: number;
  label: string;
}

export type InteractionEnding = (typeof INTERACTION_STATES)[number];

export interface ClientLane {
  ending: InteractionEnding;
  input: AxisPoint;
  /** Null when the interaction ended before a paint. */
  nextPaint: AxisPoint | null;
  /** Where the interaction settled, or ended unsettled or superseded. */
  end: AxisPoint;
  longFrames: AxisInterval[];
  /** Names of the requests the interaction was still waiting for when it ended. */
  pendingRequests: string[];
}

/** One server request or CLI invocation. */
export interface ProcessLane {
  trace: TraceSummary;
  interval: AxisInterval;
}

export interface TraceTimeline {
  /** Narrowest the axis is drawn; wider than its panel for a long trace. */
  minTrackWidthPx: number;
  ticks: AxisTick[];
  /** Null unless the trace is a client interaction. */
  client: ClientLane | null;
  /** The interaction's server requests, earliest first, or the one server request or CLI invocation shown. */
  processes: ProcessLane[];
}

interface Stretch {
  startMs: number;
  durationMs: number;
}

/** How a client interaction ended; null for the outcome of a server request or a CLI invocation. */
function interactionEnding(state: TraceSummary["state"]): InteractionEnding | null {
  switch (state) {
    case "settled":
    case "unsettled":
    case "superseded":
      return state;
    case "ok":
    case "error":
      return null;
  }
}

function isLongAnimationFrame(span: TraceDetailSpan): boolean {
  return span.attrs?.entryType === "long-animation-frame";
}

function isPendingRequest(span: TraceDetailSpan): boolean {
  return span.attrs?.pending === true;
}

/** Smallest of 1, 2, 5 × a power of ten that is at least `ms`. */
function roundTickStep(ms: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(ms));
  const multiple = [1, 2, 5, 10].find((factor) => factor * magnitude >= ms)!;
  return multiple * magnitude;
}

/**
 * Lay one trace out on a shared time axis whose zero is the trace's start: a
 * client interaction's input, paint, and end with its long animation frames
 * and the server requests carrying its trace id, or a single server request
 * or CLI invocation. Server requests are placed by their own clock, so the
 * axis starts before zero when one reports an earlier start than the input.
 */
export function buildTraceTimeline(shown: TraceShow): TraceTimeline {
  const primary = shown.trace.summary;
  const originMs = Date.parse(primary.startedAt);
  const ending = interactionEnding(primary.state);

  const detailSpans = shown.trace.detail?.spans ?? [];
  const longFrames: Stretch[] = detailSpans
    .filter(isLongAnimationFrame)
    .map((span) => ({ startMs: span.offsetMs, durationMs: span.durationMs }));
  const processTraces =
    ending === null ? [primary] : shown.serverSpans.map((span) => span.summary);
  const processes = processTraces.map((trace) => ({
    trace,
    startMs: Date.parse(trace.startedAt) - originMs,
    durationMs: trace.durationMs,
  }));

  const stretches: Stretch[] = [
    { startMs: 0, durationMs: primary.durationMs },
    ...longFrames,
    ...processes,
  ];
  const axisStartMs = Math.min(...stretches.map((stretch) => stretch.startMs));
  const axisEndMs = Math.max(...stretches.map((stretch) => stretch.startMs + stretch.durationMs));
  // A trace of no measurable length still gets an axis to sit on.
  const axisMs = Math.max(axisEndMs - axisStartMs, 1);

  const pointAt = (atMs: number): AxisPoint => ({
    atMs,
    position: (atMs - axisStartMs) / axisMs,
  });
  const intervalOf = ({ startMs, durationMs }: Stretch): AxisInterval => ({
    startMs,
    durationMs,
    start: (startMs - axisStartMs) / axisMs,
    width: durationMs / axisMs,
  });

  const minTrackWidthPx = Math.max(
    MIN_TRACK_WIDTH_PX,
    Math.ceil((axisMs / 1_000) * MIN_PX_PER_SECOND),
  );
  const tickStepMs = roundTickStep(axisMs / Math.floor(minTrackWidthPx / MIN_PX_PER_TICK));
  const ticks: AxisTick[] = [];
  for (
    let atMs = Math.ceil(axisStartMs / tickStepMs) * tickStepMs;
    atMs <= axisEndMs;
    atMs += tickStepMs
  ) {
    ticks.push({ ...pointAt(atMs), label: formatOffsetMs(atMs) });
  }

  const nextPaintMs = interactionNextPaintMs(primary);
  const client: ClientLane | null =
    ending === null
      ? null
      : {
          ending,
          input: pointAt(0),
          nextPaint: nextPaintMs === null ? null : pointAt(nextPaintMs),
          end: pointAt(primary.durationMs),
          longFrames: longFrames.map(intervalOf),
          pendingRequests: detailSpans.filter(isPendingRequest).map((span) => span.name),
        };

  return {
    minTrackWidthPx,
    ticks,
    client,
    processes: processes.map(({ trace, ...stretch }) => ({
      trace,
      interval: intervalOf(stretch),
    })),
  };
}
