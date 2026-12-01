import type { MergePolicy } from "@server/schemas";
import {
  inheritOptionLabel,
  mergePolicyControlLabel,
} from "./merge-policy-labels";

export type EffortDeliverySource = {
  mergeBase?: string | null;
  mergePolicy?: MergePolicy | null;
  outOfBand: boolean;
};

export type EffortDeliveryDraft = {
  mergeBase: string;
  mergePolicy: MergePolicy | "inherit";
  outOfBand: boolean;
};

export function effortDeliveryDraft(effort: EffortDeliverySource): EffortDeliveryDraft {
  return {
    mergeBase: effort.mergeBase ?? "",
    mergePolicy: effort.mergePolicy ?? "inherit",
    outOfBand: effort.outOfBand,
  };
}

export type EffortDeliveryDisplay =
  | { outOfBand: true; text: "out of band" }
  | { outOfBand: false; text: string; branch: string; policy: string };

/**
 * Summary on the delivery-settings button.
 * Out of band is "out of band"; otherwise the target branch, or `trunk`
 * when the branch is blank, and the merge-policy label the select shows.
 * `text` is that summary.
 */
export function effortDeliverySummary(
  settings: EffortDeliverySource,
  trunk: string,
  inheritedPolicy?: MergePolicy,
): EffortDeliveryDisplay {
  if (settings.outOfBand) return { outOfBand: true, text: "out of band" };
  const branch = settings.mergeBase?.trim() || trunk;
  const policy = mergePolicyControlLabel(
    settings.mergePolicy,
    // Bare "Inherit" while the parent project's policy is not loaded.
    inheritedPolicy ? inheritOptionLabel(inheritedPolicy) : "Inherit",
  );
  return { outOfBand: false, text: `${branch} · ${policy}`, branch, policy };
}

/**
 * Staged delivery fields as one Effort patch. A blank branch and Inherit
 * are each stored as none.
 */
export function effortDeliveryPatch(draft: EffortDeliveryDraft): {
  mergeBase: string | null;
  mergePolicy: MergePolicy | null;
  outOfBand: boolean;
} {
  const mergeBase = draft.mergeBase.trim();
  return {
    mergeBase: mergeBase === "" ? null : mergeBase,
    mergePolicy: draft.mergePolicy === "inherit" ? null : draft.mergePolicy,
    outOfBand: draft.outOfBand,
  };
}
