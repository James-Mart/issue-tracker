import { z } from "zod";

export const TRACE_SOURCES = ["client", "server", "cli"] as const;
export type TraceSource = (typeof TRACE_SOURCES)[number];

/**
 * How a trace ended: `ok` / `error` for server requests and CLI invocations;
 * `settled` / `unsettled` / `superseded` for client interactions.
 */
export const TRACE_STATES = ["ok", "error", "settled", "unsettled", "superseded"] as const;

export const traceSummarySchema = z
  .object({
    id: z.string().min(1),
    source: z.enum(TRACE_SOURCES),
    name: z.string().min(1),
    startedAt: z.iso.datetime(),
    durationMs: z.number().nonnegative(),
    state: z.enum(TRACE_STATES),
    /** App git sha of the process that wrote the trace; null when it has no git checkout. */
    sha: z.string().min(1).nullable(),
    /** Client interaction id shared by the server spans it caused. */
    traceId: z.string().min(1).optional(),
    /** A long-lived response; its duration is not latency. */
    stream: z.boolean().optional(),
    attrs: z.record(z.string(), z.unknown()),
  })
  .strict();
export type TraceSummary = z.infer<typeof traceSummarySchema>;

export const traceDetailSpanSchema = z
  .object({
    name: z.string().min(1),
    /** Milliseconds from the owning trace's `startedAt` when this child span started. */
    offsetMs: z.number(),
    durationMs: z.number().nonnegative(),
    attrs: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type TraceDetailSpan = z.infer<typeof traceDetailSpanSchema>;

/** Child-span timeline for one trace. */
export const traceDetailSchema = z
  .object({
    /** Matches `TraceSummary.id`. */
    id: z.string().min(1),
    spans: z.array(traceDetailSpanSchema),
  })
  .strict();
export type TraceDetail = z.infer<typeof traceDetailSchema>;

/** A human's "that was slow": it covers the trace it names and every trace in the 15 s before `at`. */
export const traceMarkerSchema = z
  .object({
    id: z.string().min(1),
    at: z.iso.datetime(),
    traceId: z.string().min(1).optional(),
    note: z.string().optional(),
  })
  .strict();
export type TraceMarker = z.infer<typeof traceMarkerSchema>;
