import type { MergePolicy } from "@server/schemas";

export type EffortDeliverySource = {
  mergeBase?: string | null;
  mergePolicy?: MergePolicy | null;
};

export type EffortDeliveryDraft = {
  mergeBase: string;
  mergePolicy: MergePolicy | "inherit";
};

export function effortDeliveryDraft(effort: EffortDeliverySource): EffortDeliveryDraft {
  return {
    mergeBase: effort.mergeBase ?? "",
    mergePolicy: effort.mergePolicy ?? "inherit",
  };
}

/**
 * Staged delivery fields as one Effort patch. A blank branch and Inherit
 * are each stored as none.
 */
export function effortDeliveryPatch(draft: EffortDeliveryDraft): {
  mergeBase: string | null;
  mergePolicy: MergePolicy | null;
} {
  const mergeBase = draft.mergeBase.trim();
  return {
    mergeBase: mergeBase === "" ? null : mergeBase,
    mergePolicy: draft.mergePolicy === "inherit" ? null : draft.mergePolicy,
  };
}
