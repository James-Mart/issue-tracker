import type { EffortPatchBody } from "@server/services/efforts";
import { useUpdateEffort } from "../api/mutations";

export type SaveEffort = (patch: EffortPatchBody) => Promise<void>;

/** Save a patch on this Effort. */
export function useSaveEffort(effortId: string): SaveEffort {
  const update = useUpdateEffort();
  return async (patch) => {
    await update.mutateAsync({ id: effortId, patch });
  };
}
