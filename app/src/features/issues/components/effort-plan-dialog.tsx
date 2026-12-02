import { useState, type ReactNode } from "react";
import type { ExecutionGate } from "@server/schemas";
import type { EffortDetail, EffortPatchBody } from "@server/services/efforts";
import { useAgentModelsQuery } from "@/features/agents/api/queries";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useStartEffortPlanningSession, useUpdateEffort } from "../api/mutations";
import { useChannelSessionsQuery } from "../api/queries";
import type { LifecycleSettingsField } from "../lib/effort-lifecycle";
import {
  gateForStartImplementation,
  START_IMPLEMENTATION_OPTIONS,
  startImplementationSlug,
} from "../lib/start-implementation-options";
import { PlannerModelSelect } from "./planner-model-select";
import { StakeholderSelect } from "./stakeholder-select";

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <DialogField>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </DialogField>
  );
}

/** The model the Effort's current planner runs on, for the reopened dialog. */
function useRunningPlannerModel(effortId: string, enabled: boolean): string | undefined {
  const planning = useChannelSessionsQuery(effortId, "planning", { enabled });
  return planning.data?.find((session) => !session.archived)?.model;
}

function PlanForm({
  effort,
  reopened,
  disabled,
  onDone,
}: {
  effort: EffortDetail;
  reopened: boolean;
  disabled: readonly LifecycleSettingsField[];
  onDone: () => void;
}) {
  const models = useAgentModelsQuery();
  const update = useUpdateEffort();
  const start = useStartEffortPlanningSession(effort.id);
  const runningModel = useRunningPlannerModel(effort.id, reopened);
  const [stakeholder, setStakeholder] = useState<string | null>(effort.stakeholder ?? null);
  const [model, setModel] = useState<string | undefined>();
  const [decomposeAuto, setDecomposeAuto] = useState(!effort.decompositionGate);
  const [executionGate, setExecutionGate] = useState<ExecutionGate>(effort.executionGate);
  const pending = update.isPending || start.isPending;
  const id = (field: string) => `effort-plan-${field}-${effort.id}`;

  const submit = async () => {
    const patch: EffortPatchBody = {};
    if (stakeholder !== (effort.stakeholder ?? null)) patch.stakeholder = stakeholder;
    const decompositionGate = !decomposeAuto;
    if (decompositionGate !== effort.decompositionGate) patch.decompositionGate = decompositionGate;
    if (executionGate !== effort.executionGate) patch.executionGate = executionGate;
    try {
      if (Object.keys(patch).length > 0) {
        await update.mutateAsync({ id: effort.id, patch });
      }
      if (!reopened) await start.mutateAsync(stakeholder === null ? { model } : undefined);
      onDone();
    } catch {
      // The mutation's toast names the refusal; the dialog stays open to retry.
    }
  };

  return (
    <>
      <DialogFields>
        <Field id={id("stakeholder")} label="Stakeholder">
          <StakeholderSelect
            id={id("stakeholder")}
            value={stakeholder ?? undefined}
            models={models.data?.models ?? []}
            loading={models.isLoading}
            disabled={pending || disabled.includes("Stakeholder")}
            onChange={setStakeholder}
          />
        </Field>
        {stakeholder === null ? (
          <Field id={id("model")} label="Planner model">
            <PlannerModelSelect
              id={id("model")}
              value={reopened ? runningModel : model}
              disabled={pending || disabled.includes("Planner model")}
              className="w-full"
              onChange={setModel}
            />
          </Field>
        ) : null}
        {effort.outOfBand ? null : (
          <>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={id("decompose")}>Decompose automatically after the outline</Label>
              <Switch
                id={id("decompose")}
                checked={decomposeAuto}
                disabled={pending}
                data-testid="effort-plan-decompose-auto"
                onCheckedChange={setDecomposeAuto}
              />
            </div>
            <Field id={id("execution")} label="Start implementation automatically after decomposing">
              <Select
                value={startImplementationSlug(executionGate)}
                disabled={pending}
                onValueChange={(slug) => setExecutionGate(gateForStartImplementation(slug))}
              >
                <SelectTrigger id={id("execution")} data-testid="effort-plan-start-implementation">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {START_IMPLEMENTATION_OPTIONS.map((option) => (
                    <SelectItem key={option.slug} value={option.slug}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </>
        )}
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
          data-testid="effort-plan-submit"
          onClick={() => void submit()}
        >
          {reopened ? "Save" : "Plan"}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Plan…: stores the stakeholder and both gates, then starts planning. Reopened
 * as Plan settings… it saves the same fields and starts nothing.
 */
export function EffortPlanDialog({
  effort,
  open,
  reopened,
  disabled,
  onOpenChange,
}: {
  effort: EffortDetail;
  open: boolean;
  reopened: boolean;
  /** Fields whose change can no longer take effect. */
  disabled: readonly LifecycleSettingsField[];
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="effort-plan-dialog">
        <DialogHeader>
          <DialogTitle>{reopened ? "Plan settings" : "Plan"}</DialogTitle>
          <DialogDescription className="sr-only">
            Who plans this effort and what happens after the outline.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <PlanForm
            effort={effort}
            reopened={reopened}
            disabled={disabled}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
