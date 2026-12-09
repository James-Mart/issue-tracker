import type { TraceSummary } from "@server/schemas/trace";
import { formatCount, formatDurationMs, formatMemory } from "./format";

export interface TraceMetric {
  label: string;
  value: string;
}

type Attrs = TraceSummary["attrs"];

/*
 * `attrs` is free-form stored JSON, and a segment written by another app
 * version may lack a key or hold another shape. A reading that is not there
 * is left out of what the page shows.
 */

function numberAttr(attrs: Attrs, key: string): number | null {
  const value = attrs[key];
  return typeof value === "number" ? value : null;
}

function stringAttr(attrs: Attrs, key: string): string | null {
  const value = attrs[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function metric(
  label: string,
  value: number | null,
  format: (value: number) => string,
): TraceMetric[] {
  return value === null ? [] : [{ label, value: format(value) }];
}

/** Input to next paint of a client interaction; null when it ended before a paint. */
export function interactionNextPaintMs(trace: TraceSummary): number | null {
  return numberAttr(trace.attrs, "nextPaintMs");
}

/** Concrete path a client interaction or a server request ran on. */
export function tracePath(trace: TraceSummary): string | null {
  return stringAttr(trace.attrs, "path");
}

/** HTTP status a server request answered, or that its connection closed before a response started. */
export function requestStatusLabel(trace: TraceSummary): string {
  const status = numberAttr(trace.attrs, "status");
  return status === null ? "no response" : String(status);
}

function routePattern(trace: TraceSummary): string | null {
  switch (trace.source) {
    case "client":
      return stringAttr(trace.attrs, "route");
    case "server": {
      // A server span is named by its method and route pattern.
      const separator = trace.name.indexOf(" ");
      return separator === -1 ? null : trace.name.slice(separator + 1);
    }
    case "cli":
      return null;
  }
}

/**
 * Project a trace ran under: the segment of its concrete path that its route
 * pattern names `:projectId`. Null for a trace on no Project route, which
 * includes every CLI invocation.
 */
export function traceProjectId(trace: TraceSummary): string | null {
  const pattern = routePattern(trace);
  const path = tracePath(trace);
  if (pattern === null || path === null) return null;
  const index = pattern.split("/").indexOf(":projectId");
  if (index === -1) return null;
  return path.split("/")[index] || null;
}

function serverRequestMetrics(attrs: Attrs): TraceMetric[] {
  const launchBlockMs = attrs.launchBlockMs;
  const blockMs =
    Array.isArray(launchBlockMs) && launchBlockMs.every((ms) => typeof ms === "number")
      ? launchBlockMs.reduce((total, ms) => total + ms, 0)
      : null;
  return [
    ...metric("subprocess", numberAttr(attrs, "launches"), formatCount),
    ...metric("block", blockMs, formatDurationMs),
    ...metric("files", numberAttr(attrs, "fileOps"), formatCount),
    ...metric("loop", numberAttr(attrs, "eventLoopDelayMs"), formatDurationMs),
    ...metric("rss", numberAttr(attrs, "rssBytes"), formatMemory),
    ...metric("heap", numberAttr(attrs, "heapUsedBytes"), formatMemory),
    ...metric("store", numberAttr(attrs, "storeSize"), formatCount),
  ];
}

function cliInvocationMetrics(attrs: Attrs): TraceMetric[] {
  const phases = attrs.phases;
  const phaseAttrs: Attrs =
    typeof phases === "object" && phases !== null && !Array.isArray(phases)
      ? (phases as Attrs)
      : {};
  return [
    ...metric("startup", numberAttr(phaseAttrs, "startupMs"), formatDurationMs),
    ...metric("store read", numberAttr(phaseAttrs, "storeReadMs"), formatDurationMs),
    ...metric("derive", numberAttr(phaseAttrs, "deriveMs"), formatDurationMs),
    ...metric("output", numberAttr(phaseAttrs, "outputMs"), formatDurationMs),
    ...metric("subprocess", numberAttr(attrs, "launches"), formatCount),
    ...metric("files", numberAttr(attrs, "fileOps"), formatCount),
    ...metric("store", numberAttr(attrs, "storeSize"), formatCount),
    ...metric("exit", numberAttr(attrs, "exitCode"), String),
  ];
}

/** What a server request or a CLI invocation cost, in the order the timeline lists it. */
export function processMetrics(trace: TraceSummary): TraceMetric[] {
  return trace.source === "cli"
    ? cliInvocationMetrics(trace.attrs)
    : serverRequestMetrics(trace.attrs);
}
