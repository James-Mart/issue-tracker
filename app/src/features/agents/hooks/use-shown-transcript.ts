import { useMemo } from "react";
import type { NestedStep, TranscriptEvent } from "@server/schemas";
import {
  withoutOrdinaryNestedToolCalls,
  withoutOrdinaryToolCalls,
} from "../lib/transcript-rows";
import { useTranscriptPreferencesStore } from "../store/use-transcript-preferences-store";

/**
 * Top-level events to render under the "Show tool use" preference.
 * `prependedRows` (raw events loaded above the first page) is restated as a
 * count of shown rows so row keys stay stable when older history loads.
 */
export function useShownTranscript(
  events: TranscriptEvent[],
  prependedRows = 0,
): { events: TranscriptEvent[]; prependedRows: number } {
  const showToolUse = useTranscriptPreferencesStore((s) => s.showToolUse);
  return useMemo(() => {
    if (showToolUse) return { events, prependedRows };
    const shown = withoutOrdinaryToolCalls(events);
    const shownNewer =
      prependedRows > 0
        ? withoutOrdinaryToolCalls(events.slice(prependedRows)).length
        : shown.length;
    return { events: shown, prependedRows: shown.length - shownNewer };
  }, [events, prependedRows, showToolUse]);
}

/** Nested steps to render under the "Show tool use" preference. */
export function useShownNestedSteps(
  steps: NestedStep[],
  nestedRunCallIds: { has(callId: string): boolean },
): NestedStep[] {
  const showToolUse = useTranscriptPreferencesStore((s) => s.showToolUse);
  return showToolUse
    ? steps
    : withoutOrdinaryNestedToolCalls(steps, nestedRunCallIds);
}
