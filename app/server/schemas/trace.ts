import { z } from "zod";

export const TRACE_SOURCES = ["client", "server", "cli"] as const;
export type TraceSource = (typeof TRACE_SOURCES)[number];

/** How a client interaction ended. */
export const INTERACTION_STATES = ["settled", "unsettled", "superseded"] as const;

/** How a trace ended: `ok` / `error` for a server request or a CLI invocation, an interaction state for a client interaction. */
export const TRACE_STATES = ["ok", "error", ...INTERACTION_STATES] as const;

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

function presentString(attrs: Record<string, unknown>, key: string): string | null {
  const value = attrs[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Route pattern on a client interaction summary, when it carries one. */
export function interactionRoute(attrs: Record<string, unknown>): string | null {
  return presentString(attrs, "route");
}

/** Real name kept on a summary whose stored name is `other`, when it carries one. */
export function foldedInteractionName(attrs: Record<string, unknown>): string | null {
  return presentString(attrs, "foldedName");
}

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

/** One finished client interaction as the browser reports it. */
export const interactionRecordSchema = z
  .object({
    /** The `x-trace-id` its requests carried. */
    traceId: z.string().min(1),
    name: z.string().min(1),
    startedAt: z.iso.datetime(),
    /** Input to settled, or to the moment it ended `unsettled` or `superseded`. */
    durationMs: z.number().nonnegative(),
    state: z.enum(INTERACTION_STATES),
    attrs: z.record(z.string(), z.unknown()),
  })
  .strict();
export type InteractionRecord = z.infer<typeof interactionRecordSchema>;

/** Full span detail of one client interaction. */
export const interactionDetailSchema = z
  .object({
    traceId: z.string().min(1),
    /** The interaction's `startedAt`, which names the detail segment it belongs in. */
    startedAt: z.iso.datetime(),
    spans: z.array(traceDetailSpanSchema),
  })
  .strict();
export type InteractionDetail = z.infer<typeof interactionDetailSchema>;

/** Body of `POST /api/traces`. */
export const clientTraceBatchSchema = z
  .object({
    records: z.array(interactionRecordSchema),
    /** Detail the browser kept, for interactions in this batch or an earlier one. */
    details: z.array(interactionDetailSchema).default([]),
  })
  .strict();
export type ClientTraceBatch = z.infer<typeof clientTraceBatchSchema>;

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

/** Body of `POST /api/traces/markers`: the moment marked slow, and the interaction it attaches to when one was recent. */
export const traceMarkerPlacementSchema = traceMarkerSchema.pick({ at: true, traceId: true }).strict();
export type TraceMarkerPlacement = z.infer<typeof traceMarkerPlacementSchema>;

/** Body of `PATCH /api/traces/markers/:id`: the note a human adds to a marker they placed. */
export const traceMarkerNoteSchema = z.object({ note: z.string().trim().min(1) }).strict();
