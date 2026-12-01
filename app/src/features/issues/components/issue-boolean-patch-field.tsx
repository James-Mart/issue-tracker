import { useId } from "react";
import type { IssuePatch } from "@server/schemas";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useUpdateIssue } from "../api/mutations";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";

type BooleanSwitchFieldProps = {
  checked: boolean;
  onSave: (next: boolean) => Promise<void>;
  testId?: string;
} & (
  | {
      /** Beside-switch on/off text. */
      labels: { on: string; off: string };
      label?: undefined;
    }
  | {
      labels?: undefined;
      /** Accessible name when the row label is the only visible name. */
      label: string;
    }
);

/** Switch that saves each flip through `onSave`. */
export function BooleanSwitchField({
  checked,
  labels,
  label,
  onSave,
  testId,
}: BooleanSwitchFieldProps) {
  const { error, saving, run } = useIssuePatchAction();
  const id = useId();
  const stateLabel = labels ? (checked ? labels.on : labels.off) : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex h-7 items-center gap-2">
        <Switch
          id={id}
          aria-label={stateLabel ? undefined : label}
          data-testid={testId}
          checked={checked}
          disabled={saving}
          onCheckedChange={(next) => {
            if (next === checked) return;
            void run(() => onSave(next));
          }}
        />
        {stateLabel ? (
          <Label htmlFor={id} className="cursor-pointer font-normal">
            {stateLabel}
          </Label>
        ) : null}
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

export function IssueBooleanPatchField({
  issueId,
  checked,
  labels,
  patchFor,
  testId,
}: {
  issueId: string;
  checked: boolean;
  labels: { on: string; off: string };
  patchFor: (next: boolean) => IssuePatch;
  testId?: string;
}) {
  const update = useUpdateIssue();
  return (
    <BooleanSwitchField
      checked={checked}
      labels={labels}
      testId={testId}
      onSave={async (next) => {
        await update.mutateAsync({ id: issueId, patch: patchFor(next) });
      }}
    />
  );
}
