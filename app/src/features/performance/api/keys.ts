import type { TraceSource } from "@server/schemas/trace";

/** The traces a read covers: one source, and for the server source only the requests no interaction started. */
export interface TraceSegmentParams {
  source: TraceSource;
  withoutTraceId: boolean;
}

export interface TraceStatsQueryParams extends TraceSegmentParams {
  from: string;
}

export interface RecentTracesQueryParams extends TraceSegmentParams {
  name: string;
}

export const performanceKeys = {
  all: ["performance"] as const,
  stats: (params: TraceStatsQueryParams) =>
    [...performanceKeys.all, "stats", params] as const,
  recentTraces: (params: RecentTracesQueryParams) =>
    [...performanceKeys.all, "recent-traces", params] as const,
  trace: (traceId: string) => [...performanceKeys.all, "trace", traceId] as const,
  markers: () => [...performanceKeys.all, "markers"] as const,
};
