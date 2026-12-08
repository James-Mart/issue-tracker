import {
  MANUAL_STAKEHOLDER_LABEL,
  MANUAL_STAKEHOLDER_VALUE,
} from "@server/fields";
import { PinSelect } from "@/components/pin-select";
import { cn } from "@/lib/utils/cn";

const MANUAL_STAKEHOLDER_OPTION = {
  value: MANUAL_STAKEHOLDER_VALUE,
  label: MANUAL_STAKEHOLDER_LABEL,
} as const;

export function StakeholderSelect({
  id,
  value,
  disabled,
  className,
  onChange,
}: {
  id?: string;
  /** Stored pin id, or undefined for manual planning. */
  value: string | undefined;
  disabled?: boolean;
  className?: string;
  onChange: (value: string | null) => void;
}) {
  return (
    <PinSelect
      id={id}
      value={value ?? MANUAL_STAKEHOLDER_VALUE}
      leadingOption={MANUAL_STAKEHOLDER_OPTION}
      disabled={disabled}
      className={cn("touch:min-h-11", className)}
      onChange={(next) =>
        onChange(next === MANUAL_STAKEHOLDER_VALUE ? null : next)
      }
    />
  );
}
