import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { request } from "@/lib/api/client";
import type { TraceStats } from "@server/services/trace-read";
import { performanceKeys, type TraceStatsQueryParams } from "./keys";

function buildStatsUrl(params: TraceStatsQueryParams): string {
  const search = new URLSearchParams({
    source: params.source,
    from: params.from,
  });
  if (params.withoutTraceId) {
    search.set("withoutTraceId", "true");
  }
  return `/api/traces/stats?${search.toString()}`;
}

export function useTraceStatsQuery(
  params: TraceStatsQueryParams,
): UseQueryResult<TraceStats, Error> {
  return useQuery({
    queryKey: performanceKeys.stats(params),
    queryFn: () => request<TraceStats>(buildStatsUrl(params)),
  });
}
