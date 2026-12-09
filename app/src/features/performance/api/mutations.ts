import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { request } from "@/lib/api/client";
import {
  interactionToMark,
  passOverOpenInteraction,
  sendRecentDetail,
  type MarkableInteraction,
} from "@/lib/trace/interactions";
import type { TraceMarkerPlacement } from "@server/schemas/trace";
import { MARKER_WINDOW_MS } from "@server/services/trace-units";
import { showMarkedSlowToast } from "../lib/marked-slow-toast";

interface SlowMoment {
  placement: TraceMarkerPlacement;
  /** What the marker attaches to; null when no interaction was recent. */
  interaction: MarkableInteraction | null;
}

/**
 * Mark now as slow: record a marker attached to the latest interaction before
 * the input that calls this, keep full detail of everything in the 15 s
 * before it, and confirm in a toast.
 */
export function useMarkSlow(): () => void {
  const { mutate } = useMutation<{ id: string }, Error, SlowMoment>({
    mutationFn: ({ placement }) =>
      request<{ id: string }>("/api/traces/markers", { method: "POST", body: placement }),
    // Callbacks given here, unlike `mutate`'s, still run after the caller
    // unmounts, as the phone sidebar sheet does when marking closes it.
    onSuccess: (marker, { interaction }) => showMarkedSlowToast(marker.id, interaction),
    onError: (err) => toast.error(`Not marked slow: ${err.message}`),
  });

  return useCallback(() => {
    passOverOpenInteraction();
    const atMs = Date.now();
    const interaction = interactionToMark();
    sendRecentDetail(atMs - MARKER_WINDOW_MS);
    mutate({
      placement: {
        at: new Date(atMs).toISOString(),
        ...(interaction && { traceId: interaction.traceId }),
      },
      interaction,
    });
  }, [mutate]);
}
