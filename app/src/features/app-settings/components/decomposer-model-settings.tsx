import { useId } from "react";
import { PinSelect } from "@/components/pin-select";
import { Label } from "@/components/ui/label";
import {
  SETTINGS_HEADING_CLASS,
  SettingsCard,
} from "@/features/issues/components/detail-section";
import {
  DECOMPOSER_SLOTS,
  type DecomposerSlot,
} from "@server/decomposer-slots";
import type { DecomposerModels } from "@server/schemas";

function DecomposerModelPicker({
  slot,
  label,
  value,
  disabled,
  onPick,
}: {
  slot: DecomposerSlot;
  label: string;
  value: string;
  disabled: boolean;
  onPick: (slot: DecomposerSlot, pinId: string) => void;
}) {
  const id = useId();

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} className={SETTINGS_HEADING_CLASS}>
        {label}
      </Label>
      <PinSelect
        id={id}
        value={value}
        disabled={disabled}
        aria-label={label}
        data-testid={`decomposer-model-${slot}`}
        className="w-full touch:min-h-11"
        onChange={(pinId) => onPick(slot, pinId)}
      />
    </div>
  );
}

const DECOMPOSER_LABELS: Record<DecomposerSlot, string> = {
  primary: "Primary decomposer",
  secondary: "Secondary decomposer",
};

export function DecomposerModelSettingsCard({
  models,
  pending,
  onPick,
}: {
  models: DecomposerModels;
  pending: boolean;
  onPick: (slot: DecomposerSlot, pinId: string) => void;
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
            disabled={pending}
            onPick={onPick}
          />
        ))}
      </div>
    </SettingsCard>
  );
}
