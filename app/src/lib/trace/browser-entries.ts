import type { TraceDetailSpan } from "@server/schemas/trace";
import { recordedMs } from "@server/services/trace-units";

/** A Long Animation Frames entry; TypeScript's DOM types do not have it yet. */
interface LongAnimationFrameTiming extends PerformanceEntry {
  blockingDuration: number;
  /** 0 when the frame did not render. */
  renderStart: number;
  scripts: readonly ScriptTiming[];
}

interface ScriptTiming extends PerformanceEntry {
  invoker: string;
  invokerType: string;
  sourceURL: string;
  sourceFunctionName: string;
  sourceCharPosition: number;
  forcedStyleAndLayoutDuration: number;
}

const ENTRY_TYPES = ["long-animation-frame", "event"];

let observer: PerformanceObserver | null = null;
let held: PerformanceEntry[] = [];
let heldForMs = 0;

function hold(entries: PerformanceEntryList): void {
  held.push(...entries);
  const cutoff = performance.now() - heldForMs;
  held = held.filter((entry) => entry.startTime + entry.duration >= cutoff);
}

/**
 * Hold the page's Long Animation Frames and Event Timing entries, including
 * those reported before this call, until `holdForMs` after each one ends.
 * Event Timing reports events whose next paint took 104 ms or more. A
 * browser that supports neither entry type holds nothing.
 */
export function holdBrowserEntries(holdForMs: number): void {
  heldForMs = holdForMs;
  // Older browsers have no `PerformanceObserver` at all.
  if (typeof PerformanceObserver !== "function") return;
  const types = ENTRY_TYPES.filter((type) => PerformanceObserver.supportedEntryTypes.includes(type));
  if (types.length === 0) return;
  observer = new PerformanceObserver((list) => hold(list.getEntries()));
  for (const type of types) observer.observe({ type, buffered: true });
}

function frameAttrs(frame: LongAnimationFrameTiming): Record<string, unknown> {
  return {
    entryType: frame.entryType,
    blockingMs: recordedMs(frame.blockingDuration),
    renderMs:
      frame.renderStart === 0 ? 0 : recordedMs(frame.startTime + frame.duration - frame.renderStart),
    scripts: frame.scripts.map((script) => ({
      invoker: script.invoker,
      invokerType: script.invokerType,
      sourceURL: script.sourceURL,
      sourceFunctionName: script.sourceFunctionName,
      sourceCharPosition: script.sourceCharPosition,
      durationMs: recordedMs(script.duration),
      forcedStyleAndLayoutMs: recordedMs(script.forcedStyleAndLayoutDuration),
    })),
  };
}

function eventAttrs(event: PerformanceEventTiming): Record<string, unknown> {
  return {
    entryType: event.entryType,
    inputDelayMs: recordedMs(event.processingStart - event.startTime),
    processingMs: recordedMs(event.processingEnd - event.processingStart),
  };
}

function entrySpan(entry: PerformanceEntry, from: number): TraceDetailSpan {
  const timing = {
    offsetMs: recordedMs(entry.startTime - from),
    durationMs: recordedMs(entry.duration),
  };
  return entry.entryType === "event"
    ? { name: `event ${entry.name}`, ...timing, attrs: eventAttrs(entry as PerformanceEventTiming) }
    : {
        name: "long animation frame",
        ...timing,
        attrs: frameAttrs(entry as LongAnimationFrameTiming),
      };
}

/**
 * Detail spans, oldest first, for the held entries that overlap `from` to
 * `to` on the `performance.now()` clock, offset from `from`. Includes what
 * the browser has measured but not yet delivered.
 */
export function browserEntrySpans(from: number, to: number): TraceDetailSpan[] {
  if (observer) hold(observer.takeRecords());
  return held
    .filter((entry) => entry.startTime <= to && entry.startTime + entry.duration >= from)
    .sort((a, b) => a.startTime - b.startTime)
    .map((entry) => entrySpan(entry, from));
}
