import {
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { ChevronRight } from "lucide-react";
import { FIELD_LABELS } from "@server/fields";
import type { MergePolicy } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogField,
  DialogFields,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formControlSurface } from "@/components/ui/form-surfaces";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils/cn";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import { useSaveEffort } from "../hooks/use-save-effort";
import {
  effortDeliveryDraft,
  effortDeliveryPatch,
  effortDeliverySummary,
  type EffortDeliveryDraft,
  type EffortDeliverySource,
} from "../lib/effort-delivery-summary";
import { inheritOptionLabel } from "../lib/merge-policy-labels";
import { MergePolicySelect } from "./merge-policy-select";

export const DELIVERY_SETTINGS_LABEL = "Delivery settings";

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

function DeliverySettingsDialog({
  effortId,
  effort,
  trunk,
  inheritedPolicy,
  open,
  onOpenChange,
}: {
  effortId: string;
  effort: EffortDeliverySource;
  trunk: string;
  inheritedPolicy: MergePolicy | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const save = useSaveEffort(effortId);
  const { error, saving, run } = useIssuePatchAction();
  const baseId = useId();
  const outOfBandId = `${baseId}-out-of-band`;
  const [draft, setDraft] = useState<EffortDeliveryDraft>(() =>
    effortDeliveryDraft(effort),
  );
  const effortRef = useRef(effort);
  effortRef.current = effort;

  // Reseed only as the dialog opens. A live effort update must not wipe the draft.
  useEffect(() => {
    if (open) setDraft(effortDeliveryDraft(effortRef.current));
  }, [open, effortId]);

  const saveDraft = () => {
    void run(async () => {
      await save(effortDeliveryPatch(draft));
      onOpenChange(false);
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving && !next) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        data-testid="effort-delivery-settings-dialog"
      >
        <DialogHeader>
          <DialogTitle>{DELIVERY_SETTINGS_LABEL}</DialogTitle>
        </DialogHeader>
        <DialogFields>
          <TargetBranchPolicyFields
            idPrefix={baseId}
            testIdPrefix="effort-delivery"
            draft={draft}
            setDraft={setDraft}
            trunk={trunk}
            inheritedPolicy={inheritedPolicy}
            branchDisabled={saving}
            policyDisabled={saving || draft.outOfBand}
          />
          <DialogField>
            <Label htmlFor={outOfBandId}>{FIELD_LABELS.outOfBand}</Label>
            <Switch
              id={outOfBandId}
              checked={draft.outOfBand}
              disabled={saving}
              data-testid="effort-delivery-out-of-band"
              onCheckedChange={(outOfBand) =>
                setDraft((current) => ({ ...current, outOfBand }))
              }
            />
          </DialogField>
        </DialogFields>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button
            type="button"
            disabled={saving}
            data-testid="effort-delivery-cancel"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={saving}
            data-testid="effort-delivery-save"
            onClick={saveDraft}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Delivery summary button. Edits stay in the dialog until Save. */
export function EffortDeliverySettings({
  effort,
  trunk,
  inheritedPolicy,
}: {
  effort: EffortDetail;
  trunk: string;
  inheritedPolicy: MergePolicy | undefined;
}) {
  const [open, setOpen] = useState(false);
  const summary = effortDeliverySummary(effort, trunk, inheritedPolicy);

  return (
    <>
      <button
        type="button"
        className={cn(
          formControlSurface,
          "flex h-auto min-h-7 w-full items-center justify-between gap-1 whitespace-normal rounded-md px-2.5 py-1 text-left text-sm font-normal leading-5 touch:min-h-11",
        )}
        aria-label={`${DELIVERY_SETTINGS_LABEL}, ${summary.text}`}
        data-testid="effort-delivery-settings"
        onClick={() => setOpen(true)}
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline">
          {summary.outOfBand ? (
            summary.text
          ) : (
            <>
              <span className="min-w-0 break-words font-mono text-[13px] tabular-nums">
                {summary.branch}
              </span>
              <span>{` · ${summary.policy}`}</span>
            </>
          )}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
      </button>
      <DeliverySettingsDialog
        effortId={effort.id}
        effort={effort}
        trunk={trunk}
        inheritedPolicy={inheritedPolicy}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
