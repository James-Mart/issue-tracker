import { tracesDir } from "../config.js";
import {
  foldedInteractionName,
  interactionRoute,
  traceSummarySchema,
  type TraceSummary,
} from "../schemas/trace.js";
import { readSegment, summarySegments } from "./trace-store.js";

/** Distinct interaction names a route records before further names fold into `other`. */
const MAX_INTERACTION_NAMES_PER_ROUTE = 50;

/** Stored `name` of an interaction that did not fit in its route's set. */
const FOLDED_INTERACTION_NAME = "other";

/**
 * Names already recorded for each route. Rebuilt from client summaries after
 * retention, then grown as this process admits a new name. Writers only
 * append, so a fresh process has to read the store or it would admit another
 * full set.
 */
let namesByRoute = new Map<string, Set<string>>();
/** `tracesDir` the map was loaded from. A different store reloads. */
let loadedDir: string | null = null;

/**
 * Records `name` for `route` when that route has room. True when the
 * interaction keeps `name`; false when it must be stored as `other`.
 */
function admit(route: string, name: string): boolean {
  let names = namesByRoute.get(route);
  if (!names) {
    names = new Set();
    namesByRoute.set(route, names);
  }
  if (names.has(name)) return true;
  if (names.size >= MAX_INTERACTION_NAMES_PER_ROUTE) return false;
  names.add(name);
  return true;
}

function rememberStoredName(trace: TraceSummary): void {
  const route = interactionRoute(trace.attrs);
  // A folded summary's stored name is `other`, which is not one of the route's names.
  if (!route || foldedInteractionName(trace.attrs)) return;
  admit(route, trace.name);
}

/**
 * Rebuild admitted names from client summaries on disk, earliest first, so
 * the route's slots stay with the names recorded first.
 */
export function loadAdmittedInteractionNames(): void {
  const dir = tracesDir;
  namesByRoute = new Map();
  const segments = summarySegments()
    .filter((segment) => segment.source === "client")
    .sort((a, b) => a.day.localeCompare(b.day));
  for (const segment of segments) {
    for (const trace of readSegment(segment, traceSummarySchema).records) {
      rememberStoredName(trace);
    }
  }
  loadedDir = dir;
}

function ensureLoaded(): void {
  if (loadedDir !== tracesDir) loadAdmittedInteractionNames();
}

/**
 * Name and attrs to store for one client interaction. A route records at most
 * 50 distinct names, earliest first. A further distinct name is stored as
 * `other`, with the real name on `attrs.foldedName`.
 */
export function storedInteraction(
  name: string,
  attrs: Record<string, unknown>,
): { name: string; attrs: Record<string, unknown> } {
  ensureLoaded();
  // The cap is per route. A record that names no route is stored under its own name.
  const route = interactionRoute(attrs);
  if (!route || admit(route, name)) return { name, attrs };
  return { name: FOLDED_INTERACTION_NAME, attrs: { ...attrs, foldedName: name } };
}
