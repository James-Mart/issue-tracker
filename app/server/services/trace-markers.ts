import { randomUUID } from "node:crypto";
import type { TraceMarker, TraceMarkerPlacement } from "../schemas/trace.js";
import { storeRecentDetail } from "./request-spans.js";
import { appendTraceMarker } from "./trace-store.js";
import { MARKER_WINDOW_MS } from "./trace-units.js";

/**
 * Record a slow marker the browser placed, and keep the full detail of every
 * server request that ended in the 15 s before it. The browser sends the
 * detail of its own interactions in that window itself.
 */
export function placeTraceMarker(placement: TraceMarkerPlacement): TraceMarker {
  const marker: TraceMarker = { id: randomUUID(), ...placement };
  appendTraceMarker("client", marker);
  storeRecentDetail(Date.parse(marker.at) - MARKER_WINDOW_MS);
  return marker;
}
