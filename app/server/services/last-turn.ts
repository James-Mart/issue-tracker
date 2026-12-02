import type { LastTurn, TranscriptEvent, TranscriptEventInput, TurnEnd } from "../schemas.js";

/**
 * Turn-boundary rule: a prompt is the human's, an assistant reply the
 * agent's, an error or host-crash note a failure, and `run_cancelled` a cancel.
 */
export function turnEndOf(type: TranscriptEventInput["type"]): TurnEnd | undefined {
  switch (type) {
    case "prompt":
      return "human";
    case "assistant":
      return "agent";
    case "error":
    case "host_crash_recovery":
      return "failed";
    case "run_cancelled":
      return "cancelled";
    default:
      return undefined;
  }
}

/** The last turn as `event` leaves it, or undefined when `event` is no turn boundary. */
export function lastTurnAfter(event: TranscriptEvent): LastTurn | undefined {
  const end = turnEndOf(event.type);
  if (end === undefined) return undefined;
  if (event.type === "error" || event.type === "host_crash_recovery") {
    return { end, at: event.at, reason: event.message.split("\n")[0]!.trim() };
  }
  return { end, at: event.at };
}

/** The transcript's last turn-boundary event, or undefined when it has none. */
export function lastTurnBoundary(
  events: readonly TranscriptEvent[],
): TranscriptEvent | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    if (turnEndOf(events[i]!.type) !== undefined) return events[i];
  }
  return undefined;
}

export function lastTurnFromTranscript(
  events: readonly TranscriptEvent[],
): LastTurn | undefined {
  const boundary = lastTurnBoundary(events);
  return boundary && lastTurnAfter(boundary);
}
