import { useId } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AgentModel } from "@/features/agents/api/client";
import {
  SETTINGS_HEADING_CLASS,
  SettingsCard,
} from "@/features/issues/components/detail-section";
import {
  DECOMPOSER_SLOTS,
  type DecomposerSlot,
} from "@server/decomposer-slots";
import type { DecomposerModels } from "@server/schemas";

function shownModelLabel(models: readonly AgentModel[], modelId: string): string {
  return models.find((model) => model.id === modelId)?.displayName ?? modelId;
}

function DecomposerModelPicker({
  slot,
  label,
  value,
  models,
  disabled,
  onPick,
}: {
  slot: DecomposerSlot;
  label: string;
  value: string;
  models: readonly AgentModel[];
  disabled: boolean;
  onPick: (slot: DecomposerSlot, modelId: string) => void;
}) {
  const id = useId();
  const inCatalog = models.some((model) => model.id === value);

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} className={SETTINGS_HEADING_CLASS}>
        {label}
      </Label>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(modelId) => onPick(slot, modelId)}
      >
        <SelectTrigger
          id={id}
          aria-label={label}
          data-testid={`decomposer-model-${slot}`}
          className="h-8 w-full min-w-0 gap-2 px-2.5 font-mono text-xs touch:h-11"
        >
          <SelectValue>{shownModelLabel(models, value)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {/* A stored id can outlive the catalog. This item keeps that selection visible. */}
          {inCatalog ? null : <SelectItem value={value}>{value}</SelectItem>}
          {models.map((model) => (
            <SelectItem key={model.id} value={model.id}>
              {model.displayName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const DECOMPOSER_LABELS: Record<DecomposerSlot, string> = {
  primary: "Primary decomposer",
  secondary: "Secondary decomposer",
};

export function DecomposerModelSettingsCard({
  models,
  entries,
  pending,
  onPick,
}: {
  models: DecomposerModels;
  entries: readonly AgentModel[];
  pending: boolean;
  onPick: (slot: DecomposerSlot, modelId: string) => void;
}) {
  return (
    <SettingsCard title="Decomposer" data-testid="decomposer-model-settings">
      <div className="flex flex-col gap-4">
        {DECOMPOSER_SLOTS.map((slot) => (
          <DecomposerModelPicker
            key={slot}
            slot={slot}
            label={DECOMPOSER_LABELS[slot]}
            value={models[slot]}
            models={entries}
            disabled={pending}
            onPick={onPick}
          />
        ))}
      </div>
    </SettingsCard>
  );
}
