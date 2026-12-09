import type {
  INTERACTION_STATES,
  InteractionDetail,
  InteractionRecord,
} from "@server/schemas/trace";
import { MARKER_WINDOW_MS, recordedMs } from "@server/services/trace-units";
import { browserEntrySpans } from "./browser-entries";
import { queueInteraction, queueInteractionDetail, sendPendingTraces } from "./delivery";

/** An interaction still pending this long after its input ends `unsettled`. */
const UNSETTLED_AFTER_MS = 15_000;
/** Interactions that take longer than this to end keep their full detail. */
const DETAIL_THRESHOLD_MS = 200;
/**
 * How long a browser timing entry must outlive its end to reach every
 * interaction it overlaps: an interaction lasts at most `UNSETTLED_AFTER_MS`
 * and its detail is held `MARKER_WINDOW_MS` after it ends.
 */
export const BROWSER_ENTRY_HOLD_MS = UNSETTLED_AFTER_MS + MARKER_WINDOW_MS;

type InteractionState = (typeof INTERACTION_STATES)[number];

/** What an input turned out to be, read off the page when its interaction begins. */
export interface InteractionDescription {
  name: string;
  attrs: Record<string, unknown>;
}

interface Span {
  name: string;
  startedAt: number;
  /** Null while the work is in flight. */
  endedAt: number | null;
  attrs?: Record<string, unknown>;
}

/** Times are `performance.now()` readings unless named `Ms`. */
interface OpenInteraction {
  traceId: string;
  name: string;
  attrs: Record<string, unknown>;
  startedAt: number;
  /** Epoch milliseconds of `startedAt`. */
  startedAtMs: number;
  nextPaintAt: number | null;
  /** The latest frame painted with nothing in flight; null while work is in flight. */
  settledAt: number | null;
  frameWatched: boolean;
  idleWatched: boolean;
  spans: Span[];
  /** Spans in flight. */
  pending: number;
  unsettledTimer: ReturnType<typeof setTimeout>;
  /** Milliseconds tracing itself has spent on this interaction. */
  overheadMs: number;
  /** Never the interaction a slow marker attaches to. */
  passedOver: boolean;
  /** Closed the sidebar. Opening it later passes this interaction over. */
  closedSidebar: boolean;
}

/** A finished interaction, as a slow marker attaches to it. */
export interface MarkableInteraction {
  traceId: string;
  name: string;
}

interface RecentInteraction {
  summary: MarkableInteraction;
  passedOver: boolean;
  closedSidebar: boolean;
  endedAtMs: number;
  /** Null once the detail has been queued for the server. */
  unsentDetail: (() => InteractionDetail) | null;
}

/** The open interaction's hold on one piece of work it is waiting for. */
interface InteractionHold {
  traceId: string;
  /** The work ended; `attrs` describe how. */
  release(attrs?: Record<string, unknown>): void;
}

/** A request the open interaction started. */
export interface RequestTrace {
  /** The `x-trace-id` the request carries. */
  traceId: string;
  /** The response has been read; `status` is null when none arrived. */
  returned(status: number | null): void;
}

let open: OpenInteraction | null = null;
let inBackground = false;
/** Finished interactions, oldest end first. */
const recent: RecentInteraction[] = [];

/** Not `crypto.randomUUID`, which exists only in secure contexts. */
function newTraceId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Run `callback` once the frame after now is on screen. */
function afterNextPaint(callback: () => void): void {
  // A task queued from a frame callback runs after that frame has painted.
  requestAnimationFrame(() => setTimeout(callback, 0));
}

/**
 * Run `callback` once the main thread has no task waiting. Rendering that is
 * still under way, in one task or in slices, keeps a task waiting.
 */
function whenIdle(callback: () => void): void {
  if (typeof requestIdleCallback === "function") requestIdleCallback(callback);
  // Safari has no `requestIdleCallback`; the next task stands in for it.
  else setTimeout(callback, 0);
}

/*
 * How an interaction settles. Every frame is watched from the input on. The
 * first one painted is its next paint. One painted while nothing is in
 * flight may be the one that shows the result: it is the settled moment
 * unless work starts, or a later frame paints, before the main thread goes
 * idle.
 */

function watchNextFrame(interaction: OpenInteraction): void {
  if (interaction.frameWatched) return;
  interaction.frameWatched = true;
  afterNextPaint(() => framePainted(interaction));
}

function framePainted(interaction: OpenInteraction): void {
  if (interaction !== open) return;
  const now = performance.now();
  interaction.frameWatched = false;
  interaction.nextPaintAt ??= now;
  if (interaction.pending === 0) {
    interaction.settledAt = now;
    watchNextFrame(interaction);
    if (!interaction.idleWatched) {
      interaction.idleWatched = true;
      whenIdle(() => wentIdle(interaction));
    }
  }
  interaction.overheadMs += performance.now() - now;
}

function wentIdle(interaction: OpenInteraction): void {
  if (interaction !== open) return;
  interaction.idleWatched = false;
  if (interaction.settledAt !== null) finish(interaction, "settled", interaction.settledAt);
}

function dropExpiredRecent(nowMs: number): void {
  const firstHeld = recent.findIndex((held) => held.endedAtMs >= nowMs - MARKER_WINDOW_MS);
  recent.splice(0, firstHeld === -1 ? recent.length : firstHeld);
}

function finish(interaction: OpenInteraction, state: InteractionState, endedAt: number): void {
  const entered = performance.now();
  clearTimeout(interaction.unsettledTimer);
  open = null;
  const { traceId, name, startedAt } = interaction;
  const startedAtIso = new Date(interaction.startedAtMs).toISOString();
  const durationMs = recordedMs(endedAt - startedAt);
  const detail = (): InteractionDetail => ({
    traceId,
    startedAt: startedAtIso,
    spans: [
      ...interaction.spans.map((span) => ({
        name: span.name,
        offsetMs: recordedMs(span.startedAt - startedAt),
        durationMs: recordedMs((span.endedAt ?? endedAt) - span.startedAt),
        attrs: span.endedAt === null ? { pending: true } : span.attrs,
      })),
      ...browserEntrySpans(startedAt, endedAt),
    ],
  });
  const keepsDetail = durationMs > DETAIL_THRESHOLD_MS;
  const endedAtMs = interaction.startedAtMs + durationMs;
  dropExpiredRecent(endedAtMs);
  recent.push({
    summary: { traceId, name },
    passedOver: interaction.passedOver,
    closedSidebar: interaction.closedSidebar,
    endedAtMs,
    unsentDetail: keepsDetail ? null : detail,
  });
  const record: InteractionRecord = {
    traceId,
    name,
    startedAt: startedAtIso,
    durationMs,
    state,
    attrs: {
      ...interaction.attrs,
      nextPaintMs:
        interaction.nextPaintAt === null ? null : recordedMs(interaction.nextPaintAt - startedAt),
      requests: interaction.spans.length,
      overheadMs: recordedMs(interaction.overheadMs + performance.now() - entered),
    },
  };
  queueInteraction(record);
  if (keepsDetail) queueInteractionDetail(detail);
}

/**
 * Start the interaction of an input that happened at `startedAt` on the
 * `performance.now()` clock. The one still open ends `superseded`.
 * `describe` runs once, as part of the tracing overhead the interaction
 * reports.
 */
export function beginInteraction(startedAt: number, describe: () => InteractionDescription): void {
  const entered = performance.now();
  if (open) finish(open, "superseded", entered);
  const { name, attrs } = describe();
  const interaction: OpenInteraction = {
    traceId: newTraceId(),
    name,
    attrs,
    startedAt,
    startedAtMs: Date.now() - (entered - startedAt),
    nextPaintAt: null,
    settledAt: null,
    frameWatched: false,
    idleWatched: false,
    spans: [],
    pending: 0,
    unsettledTimer: setTimeout(
      () => finish(interaction, "unsettled", performance.now()),
      UNSETTLED_AFTER_MS - (entered - startedAt),
    ),
    overheadMs: 0,
    passedOver: false,
    closedSidebar: false,
  };
  open = interaction;
  watchNextFrame(interaction);
  interaction.overheadMs = performance.now() - entered;
}

/**
 * Whether the open interaction's input is still on its way to the screen. A
 * click or submit the browser dispatches for an input it already delivered
 * (Enter on a button, a label's control, a button's form) arrives then, and
 * belongs to that input's interaction.
 */
export function inputAwaitsPaint(): boolean {
  return open !== null && open.nextPaintAt === null;
}

function holdOpenInteraction(name: string): InteractionHold | undefined {
  const interaction = open;
  if (!interaction || inBackground) return undefined;
  const startedAt = performance.now();
  const span: Span = { name, startedAt, endedAt: null };
  interaction.spans.push(span);
  interaction.pending += 1;
  interaction.settledAt = null;
  interaction.overheadMs += performance.now() - startedAt;
  return {
    traceId: interaction.traceId,
    release(attrs) {
      if (interaction !== open) return;
      const endedAt = performance.now();
      span.endedAt = endedAt;
      span.attrs = attrs;
      interaction.pending -= 1;
      if (interaction.pending === 0) watchNextFrame(interaction);
      interaction.overheadMs += performance.now() - endedAt;
    },
  };
}

/**
 * Attribute a request that is about to be sent to the open interaction,
 * which then stays unsettled until the request has returned. Undefined when
 * no interaction is open or the caller is background work.
 */
export function traceRequest(method: string, url: string): RequestTrace | undefined {
  const hold = holdOpenInteraction(`${method} ${url.split("?")[0]}`);
  return hold && { traceId: hold.traceId, returned: (status) => hold.release({ status }) };
}

/**
 * Keep the open interaction unsettled until `work` ends. For a load the
 * shared request client never sees, such as a code-split chunk; `name` is
 * its span in the interaction's detail.
 */
export function awaitedByInteraction<T>(name: string, work: Promise<T>): Promise<T> {
  const hold = holdOpenInteraction(name);
  if (hold) {
    const release = () => hold.release();
    work.then(release, release);
  }
  return work;
}

/**
 * Run one tick of an interval poll. A request `tick` starts before it
 * returns is background work: it carries no trace id and no interaction
 * waits for it.
 */
export function runAsBackground<T>(tick: () => T): T {
  const outer = inBackground;
  inBackground = true;
  try {
    return tick();
  } finally {
    inBackground = outer;
  }
}

/**
 * Whether the caller is running inside `runAsBackground`. Code that sends
 * its request after the tick has returned reads this while still inside it
 * and passes the answer on, e.g. `request(url, { background })`.
 */
export function isBackgroundWork(): boolean {
  return inBackground;
}

/**
 * Keep the open interaction from ever being the one a slow marker attaches
 * to. For an input that reaches for the marker rather than one that may
 * have been slow, such as opening the sidebar to press "Mark slow".
 */
export function passOverOpenInteraction(): void {
  if (open) open.passedOver = true;
}

/**
 * Remember that the open interaction closed the sidebar. It stays eligible
 * for a slow marker until the sidebar opens, which passes it over.
 */
export function noteSidebarClose(): void {
  if (open) open.closedSidebar = true;
}

/**
 * Pass over opening the sidebar and any close still in the marker window,
 * before either can be the interaction a marker attaches to.
 */
export function passOverSidebarOpen(): void {
  passOverOpenInteraction();
  dropExpiredRecent(Date.now());
  for (const held of recent) {
    if (held.closedSidebar) held.passedOver = true;
  }
}

/**
 * The interaction a slow marker placed now attaches to: the latest to end
 * within the last 15 s that was not passed over. Null when there is none.
 * The one still open is never it.
 */
export function interactionToMark(): MarkableInteraction | null {
  dropExpiredRecent(Date.now());
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    if (!recent[i].passedOver) return recent[i].summary;
  }
  return null;
}

/**
 * Send the server the full detail of every interaction that ended at or
 * after `sinceMs` (epoch milliseconds), within the last 15 s, too quickly to
 * have sent it already.
 */
export function sendRecentDetail(sinceMs: number): Promise<void> {
  dropExpiredRecent(Date.now());
  for (const held of recent) {
    if (held.endedAtMs < sinceMs || held.unsentDetail === null) continue;
    queueInteractionDetail(held.unsentDetail);
    held.unsentDetail = null;
  }
  return sendPendingTraces();
}
