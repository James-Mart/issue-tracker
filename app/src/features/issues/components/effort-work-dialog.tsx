import { useState } from "react";
import type { ExecutionGate } from "@server/schemas";
import type { EffortDetail, EffortPatchBody } from "@server/services/efforts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogField,
  DialogFields,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useDecomposeOutline, useUpdateEffort } from "../api/mutations";
import { usePlaceEffortWork } from "../api/effort-placement";
import { useEffortProject } from "../hooks/use-effort-project";
import {
  effortDeliveryDraft,
  effortDeliveryPatch,
  type EffortDeliveryDraft,
} from "../lib/effort-delivery-summary";
import type { LifecycleDialog, LifecycleSettingsField } from "../lib/effort-lifecycle";
import { TargetBranchPolicyFields } from "./target-branch-policy-fields";
import { StartImplementationSelect } from "./start-implementation-select";

/** The Work root stage's dialogs. */
export type WorkDialog = Exclude<LifecycleDialog, "plan">;

const WORK_DIALOG_TITLES: Record<WorkDialog, string> = {
  decompose: "Decompose",
  redecompose: "Redecompose",
  update: "Update",
  reconcile: "Reconcile only",
};

/** Names the settings button that reopens `dialog`, and the dialog it reopens. */
export function workSettingsTitle(dialog: WorkDialog): string {
  return `${WORK_DIALOG_TITLES[dialog]} settings`;
}

function mintsRoot(dialog: WorkDialog): dialog is "decompose" | "redecompose" {
  return dialog === "decompose" || dialog === "redecompose";
}

/** Starts the dialog's action on the settings the Effort now stores. */
function useStartWork(effort: EffortDetail, dialog: WorkDialog) {
  const decompose = useDecomposeOutline(effort.id);
  const place = usePlaceEffortWork(effort.id);
  const start = async () => {
    // With roots on the Effort, the decompose route redecomposes.
    if (mintsRoot(dialog)) {
      await decompose.mutateAsync(undefined);
      return;
    }
    // The lifecycle offers Update… and Reconcile only… only on an open root.
    await place.mutateAsync({ rootId: effort.lifecycle.root!.id, action: dialog });
  };
  return { start, pending: decompose.isPending || place.isPending };
}

function WorkForm({
  effort,
  dialog,
  reopened,
  disabled,
  onDone,
}: {
  effort: EffortDetail;
  dialog: WorkDialog;
  reopened: boolean;
  disabled: readonly LifecycleSettingsField[];
  onDone: () => void;
}) {
  const update = useUpdateEffort();
  const work = useStartWork(effort, dialog);
  const project = useEffortProject(effort.partOf);
  const [executionGate, setExecutionGate] = useState<ExecutionGate>(effort.executionGate);
  const [delivery, setDelivery] = useState<EffortDeliveryDraft>(() => effortDeliveryDraft(effort));
  const pending = update.isPending || work.pending;
  const withDelivery = mintsRoot(dialog);
  const id = (field: string) => `effort-work-${field}-${effort.id}`;

  const submit = async () => {
    const patch: EffortPatchBody = {};
    if (executionGate !== effort.executionGate) patch.executionGate = executionGate;
    if (withDelivery) {
      const { mergeBase, mergePolicy } = effortDeliveryPatch(delivery);
      if (mergeBase !== (effort.mergeBase ?? null)) patch.mergeBase = mergeBase;
      if (mergePolicy !== (effort.mergePolicy ?? null)) patch.mergePolicy = mergePolicy;
    }
    try {
      if (Object.keys(patch).length > 0) {
        await update.mutateAsync({ id: effort.id, patch });
      }
      if (!reopened) await work.start();
      onDone();
    } catch {
      // The mutation's toast names the refusal; the dialog stays open to retry.
    }
  };

  return (
    <>
      <DialogFields>
        <DialogField>
          <Label htmlFor={id("execution")}>Start implementation automatically</Label>
          <StartImplementationSelect
            id={id("execution")}
            testId="effort-work-start-implementation"
            value={executionGate}
            disabled={pending}
            onChange={setExecutionGate}
          />
        </DialogField>
        {withDelivery ? (
          <TargetBranchPolicyFields
            idPrefix={id("delivery")}
            testIdPrefix="effort-work"
            draft={delivery}
            setDraft={setDelivery}
            trunk={project?.trunk ?? "main"}
            inheritedPolicy={project?.mergePolicy}
            branchDisabled={pending || disabled.includes("Target branch")}
            policyDisabled={pending || disabled.includes("Merge policy")}
          />
        ) : null}
      </DialogFields>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={pending}
          aria-busy={pending || undefined}
          data-testid="effort-work-submit"
          onClick={() => void submit()}
        >
          {reopened ? "Save" : WORK_DIALOG_TITLES[dialog]}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Decompose…, Redecompose…, Update…, and Reconcile only…: stores the settings
 * the action reads, then starts it. Reopened from the stage's settings button
 * it saves the same fields and starts nothing.
 */
export function EffortWorkDialog({
  effort,
  dialog,
  open,
  reopened,
  disabled,
  onOpenChange,
}: {
  effort: EffortDetail;
  dialog: WorkDialog;
  open: boolean;
  reopened: boolean;
  /** Fields whose change can no longer take effect. */
  disabled: readonly LifecycleSettingsField[];
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="effort-work-dialog" data-dialog={dialog}>
        <DialogHeader>
          <DialogTitle>
            {reopened ? workSettingsTitle(dialog) : WORK_DIALOG_TITLES[dialog]}
          </DialogTitle>
          <DialogDescription className="sr-only">
            The settings this action reads when it runs.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <WorkForm
            effort={effort}
            dialog={dialog}
            reopened={reopened}
            disabled={disabled}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
