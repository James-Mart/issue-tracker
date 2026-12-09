import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { request } from "@/lib/api/client";
import { ApiError } from "@/lib/api/errors";
import type {
  TraceList,
  TraceMarkerList,
  TraceShow,
  TraceStats,
} from "@server/services/trace-read";
import {
  performanceKeys,
  type RecentTracesQueryParams,
  type TraceSegmentParams,
  type TraceStatsQueryParams,
} from "./keys";

export const RECENT_TRACES_LIMIT = 20;

function segmentSearchParams(params: TraceSegmentParams): URLSearchParams {
  const search = new URLSearchParams({ source: params.source });
  if (params.withoutTraceId) {
    search.set("withoutTraceId", "true");
  }
  return search;
}

function buildStatsUrl(params: TraceStatsQueryParams): string {
  const search = segmentSearchParams(params);
  search.set("from", params.from);
  return `/api/traces/stats?${search.toString()}`;
}

function buildRecentTracesUrl(params: RecentTracesQueryParams): string {
  const search = segmentSearchParams(params);
  search.set("name", params.name);
  search.set("limit", String(RECENT_TRACES_LIMIT));
  return `/api/traces?${search.toString()}`;
}

export function useTraceStatsQuery(
  params: TraceStatsQueryParams,
): UseQueryResult<TraceStats, Error> {
  return useQuery({
    queryKey: performanceKeys.stats(params),
    queryFn: () => request<TraceStats>(buildStatsUrl(params)),
  });
}

/** The newest `RECENT_TRACES_LIMIT` traces of one name. */
export function useRecentTracesQuery(
  params: RecentTracesQueryParams,
): UseQueryResult<TraceList, Error> {
  return useQuery({
    queryKey: performanceKeys.recentTraces(params),
    queryFn: () => request<TraceList>(buildRecentTracesUrl(params)),
  });
}

/** One trace with its detail and, for a client interaction, the server spans it caused. */
export function useTraceQuery(traceId: string): UseQueryResult<TraceShow, Error> {
  return useQuery({
    queryKey: performanceKeys.trace(traceId),
    queryFn: () => request<TraceShow>(`/api/traces/${encodeURIComponent(traceId)}`),
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 404) && count < 2,
  });
}

/** Human-placed slow markers, newest first, each paired with its attached interaction. */
export function useTraceMarkersQuery(): UseQueryResult<TraceMarkerList, Error> {
  return useQuery({
    queryKey: performanceKeys.markers(),
    queryFn: () => request<TraceMarkerList>("/api/traces/markers"),
  });
}
