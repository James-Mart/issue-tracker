// Units every trace source records in. No Node imports: the browser's
// interaction tracer reads these too.

/** A span duration or offset as recorded: milliseconds to one decimal. */
export function recordedMs(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/**
 * How far before a slow marker its window reaches. Each source holds the
 * detail of work that ended within it in memory, so a marker can still keep
 * it.
 */
export const MARKER_WINDOW_MS = 15_000;
