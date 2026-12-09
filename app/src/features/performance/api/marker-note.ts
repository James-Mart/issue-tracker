import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { request } from "@/lib/api/client";

/** Save the note a human adds to the slow marker they just placed. */
export function useSaveMarkerNote(markerId: string) {
  return useMutation<void, Error, string>({
    mutationFn: (note) =>
      request<void>(`/api/traces/markers/${encodeURIComponent(markerId)}`, {
        method: "PATCH",
        body: { note },
      }),
    onError: (err) => toast.error(`Note not saved: ${err.message}`),
  });
}
