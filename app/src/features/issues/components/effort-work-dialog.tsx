import { useState } from "react";
import type { ExecutionGate } from "@server/schemas";
import type { EffortDetail, EffortPatchBody } from "@server/services/efforts";
import type { NewRootShaping } from "@server/services/effort-placement-session";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { useDeriveWorkRoot, usePlaceEffortWork } from "../api/effort-placement";
import { useEffortProject } from "../hooks/use-effort-project";
import {
  effortDeliveryDraft,
  effortDeliveryPatch,
  type EffortDeliveryDraft,
} from "../lib/effort-delivery-summary";
import type {
  LifecycleDialog,
  LifecycleRoot,
  LifecycleSettingsField,
} from "../lib/effort-lifecycle";
import { TargetBranchPolicyFields } from "./target-branch-policy-fields";
import { StartImplementationSelect } from "./start-implementation-select";

/** The Work root stage's dialogs. */
export type WorkDialog = Exclude<LifecycleDialog, "plan">;

const WORK_DIALOG_TITLES: Record<WorkDialog, string> = {
  decompose: "Decompose",
  redecompose: "Redecompose",
  update: "Update",
  reconcile: "Reconcile only",
  polish: "Polish only",
  derive: "Derive work root",
};

type ShapingAsked = { gateStartsOn: boolean; secondProposal: boolean };

/**
 * The shaping choices each action asks for: the shape gate and where it
 * starts, and whether a second proposal is offered. An Update has one
 * proposal; Reconcile only and Polish only shape nothing.
 */
const SHAPING_ASKED: Record<WorkDialog, ShapingAsked | undefined> = {
  decompose: { gateStartsOn: false, secondProposal: true },
  redecompose: { gateStartsOn: false, secondProposal: true },
  update: { gateStartsOn: false, secondProposal: false },
  reconcile: undefined,
  polish: undefined,
  derive: { gateStartsOn: true, secondProposal: true },
};

type ShapingChoice = { shapeGate: boolean; secondProposal: boolean };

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
  const derive = useDeriveWorkRoot(effort.id);
  const start = async (shaping: NewRootShaping) => {
    // With roots on the Effort, the decompose route redecomposes.
    if (mintsRoot(dialog)) {
      await decompose.mutateAsync(shaping);
      return;
    }
    // The lifecycle offers Update…, Reconcile only…, Polish only…, and Derive work root… only on an open root.
    const rootId = effort.lifecycle.root!.id;
    if (dialog === "derive") {
      await derive.mutateAsync({ rootId, ...shaping });
    } else if (dialog === "update") {
      await place.mutateAsync({ rootId, action: dialog, shapeGate: shaping.shapeGate });
    } else {
      await place.mutateAsync({ rootId, action: dialog });
    }
  };
  return { start, pending: decompose.isPending || place.isPending || derive.isPending };
}

/** The source's finished unmerged Stories, and whether the source is behind. */
function DeriveSource({ root }: { root: LifecycleRoot }) {
  return (
    <>
      <div className="grid gap-1.5" data-testid="derive-reshaped">
        <p className="text-sm font-medium text-foreground">These will be reshaped:</p>
        <ul className="list-disc pl-5 text-sm text-foreground">
          {/* A live update can finish or merge the last one while the dialog is open; derive then refuses. */}
          {(root.reshaped ?? []).map((story) => (
            <li key={story.id}>{story.title}</li>
          ))}
        </ul>
      </div>
      {root.behind ? (
        <p
          role="note"
          className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm [color:hsl(var(--warning))]"
          data-testid="derive-behind"
        >
          The source is behind the outline. The derived work root will be too.
        </p>
      ) : null}
    </>
  );
}

function ShapingCheckbox({
  id,
  testId,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  testId: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <Label htmlFor={id} className="font-normal leading-snug">
        {label}
      </Label>
    </div>
  );
}

/** The shape-gate checkbox, and the second-proposal one, which only applies with the gate on. */
function ShapingFields({
  idPrefix,
  asked,
  choice,
  disabled,
  onChange,
}: {
  idPrefix: string;
  asked: ShapingAsked;
  choice: ShapingChoice;
  disabled: boolean;
  onChange: (choice: ShapingChoice) => void;
}) {
  return (
    <>
      <ShapingCheckbox
        id={`${idPrefix}-shape-gate`}
        testId="effort-work-shape-gate"
        label="Review the shape before Tasks are added"
        checked={choice.shapeGate}
        disabled={disabled}
        onChange={(shapeGate) =>
          onChange({ shapeGate, secondProposal: shapeGate && choice.secondProposal })
        }
      />
      {asked.secondProposal ? (
        <ShapingCheckbox
          id={`${idPrefix}-second-proposal`}
          testId="effort-work-second-proposal"
          label="Second proposal from the secondary decomposer"
          checked={choice.secondProposal}
          disabled={disabled || !choice.shapeGate}
          onChange={(secondProposal) => onChange({ ...choice, secondProposal })}
        />
      ) : null}
    </>
  );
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
  // Shaping is chosen per run, so the reopened settings dialog does not ask.
  const asked = reopened ? undefined : SHAPING_ASKED[dialog];
  const [shaping, setShaping] = useState<ShapingChoice>({
    shapeGate: asked?.gateStartsOn ?? false,
    secondProposal: false,
  });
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
      if (!reopened) {
        await work.start({
          shapeGate: shaping.shapeGate ? "on" : "off",
          secondProposal: shaping.secondProposal,
        });
      }
      onDone();
    } catch {
      // The mutation's toast names the refusal; the dialog stays open to retry.
    }
  };

  return (
    <>
      <DialogFields>
        {dialog === "derive" ? <DeriveSource root={effort.lifecycle.root!} /> : null}
        {asked ? (
          <ShapingFields
            idPrefix={id("shaping")}
            asked={asked}
            choice={shaping}
            disabled={pending}
            onChange={setShaping}
          />
        ) : null}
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
 * Decompose…, Redecompose…, Update…, Reconcile only…, Polish only…, and Derive work root…:
 * stores the settings the action reads, then starts it with the shaping
 * choices it takes. Reopened from the stage's settings button it saves the
 * same fields and starts nothing.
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
