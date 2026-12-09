import { randomUUID } from "node:crypto";
import type { TraceMarker, TraceMarkerPlacement } from "../schemas/trace.js";
import { IssueError } from "./errors.js";
import { storeRecentDetail } from "./request-spans.js";
import { appendTraceMarker, markerSegments, readSegmentMarkers } from "./trace-store.js";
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

/** A browser-placed marker, searching the newest days first. */
function findPlacedMarker(id: string): TraceMarker | undefined {
  const segments = markerSegments()
    .filter((segment) => segment.source === "client")
    .sort((a, b) => b.day.localeCompare(a.day));
  for (const segment of segments) {
    const marker = readSegmentMarkers(segment).records.find((record) => record.id === id);
    if (marker) return marker;
  }
  return undefined;
}

/** Save `note` on a placed marker by appending the marker again with it. */
export function saveTraceMarkerNote(id: string, note: string): void {
  const marker = findPlacedMarker(id);
  if (!marker) throw new IssueError("not_found", `unknown slow marker "${id}"`);
  appendTraceMarker("client", { ...marker, note });
}
