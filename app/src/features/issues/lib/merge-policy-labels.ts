import { MERGE_POLICY_LABELS } from "@server/fields";
import type { MergePolicy } from "@server/schemas";

/** Label for the clear-override option, e.g. "Inherit (Manual)". */
export function inheritOptionLabel(policy: MergePolicy): string {
  return `Inherit (${MERGE_POLICY_LABELS[policy]})`;
}

/** Label a merge-policy control shows. An unset or inherit value uses `inheritLabel`. */
export function mergePolicyControlLabel(
  value: MergePolicy | "inherit" | null | undefined,
  inheritLabel: string,
): string {
  if (value != null && value !== "inherit") return MERGE_POLICY_LABELS[value];
  return inheritLabel;
}
