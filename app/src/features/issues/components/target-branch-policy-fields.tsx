import type { Dispatch, SetStateAction } from "react";
import { FIELD_LABELS } from "@server/fields";
import type { MergePolicy } from "@server/schemas";
import { DialogField } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { EffortDeliveryDraft } from "../lib/effort-delivery-summary";
import { inheritOptionLabel } from "../lib/merge-policy-labels";
import { MergePolicySelect } from "./merge-policy-select";

const TARGET_BRANCH_LABEL = "Target branch";

/** Target branch and merge policy fields over an Effort's delivery draft. */
export function TargetBranchPolicyFields({
  idPrefix,
  testIdPrefix,
  draft,
  setDraft,
  trunk,
  inheritedPolicy,
  branchDisabled,
  policyDisabled,
}: {
  idPrefix: string;
  testIdPrefix: string;
  draft: EffortDeliveryDraft;
  setDraft: Dispatch<SetStateAction<EffortDeliveryDraft>>;
  trunk: string;
  inheritedPolicy: MergePolicy | undefined;
  branchDisabled: boolean;
  policyDisabled: boolean;
}) {
  const inheritLabel = inheritedPolicy ? inheritOptionLabel(inheritedPolicy) : "Inherit";
  return (
    <>
      <DialogField>
        <Label htmlFor={`${idPrefix}-branch`}>{TARGET_BRANCH_LABEL}</Label>
        <Input
          id={`${idPrefix}-branch`}
          value={draft.mergeBase}
          placeholder={trunk}
          disabled={branchDisabled}
          className="font-mono"
          data-testid={`${testIdPrefix}-target-branch`}
          onChange={(event) => {
            const mergeBase = event.target.value;
            setDraft((current) => ({ ...current, mergeBase }));
          }}
        />
      </DialogField>
      <DialogField>
        <Label htmlFor={`${idPrefix}-policy`}>{FIELD_LABELS.mergePolicy}</Label>
        <MergePolicySelect
          id={`${idPrefix}-policy`}
          testId={`${testIdPrefix}-merge-policy`}
          value={draft.mergePolicy}
          inheritLabel={inheritLabel}
          disabled={policyDisabled}
          onChange={(mergePolicy) => setDraft((current) => ({ ...current, mergePolicy }))}
        />
      </DialogField>
    </>
  );
}
