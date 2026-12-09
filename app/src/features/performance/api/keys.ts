import type { TraceSource } from "@server/schemas/trace";

export interface TraceStatsQueryParams {
  source: TraceSource;
  from: string;
  withoutTraceId: boolean;
}

export const performanceKeys = {
  all: ["performance"] as const,
  stats: (params: TraceStatsQueryParams) =>
    [...performanceKeys.all, "stats", params] as const,
};
