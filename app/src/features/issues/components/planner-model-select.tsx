import { PinSelect } from "@/components/pin-select";
import { cn } from "@/lib/utils/cn";

const PINNED_PLANNER_VALUE = "__pinned__";
const DEFAULT_PLANNER_OPTION = {
  value: PINNED_PLANNER_VALUE,
  label: "Default planner",
} as const;

/** Pin for a planning run the human drives. `undefined` selects the leading "Default planner" option. */
export function PlannerModelSelect({
  id,
  value,
  disabled,
  className,
  onChange,
}: {
  id?: string;
  value: string | undefined;
  disabled?: boolean;
  className?: string;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <PinSelect
      id={id}
      value={value ?? PINNED_PLANNER_VALUE}
      leadingOption={DEFAULT_PLANNER_OPTION}
      disabled={disabled}
      aria-label="Planner model"
      data-testid="planner-model"
      className={cn("w-auto min-w-[12rem] touch:min-h-11", className)}
      onChange={(next) =>
        onChange(next === PINNED_PLANNER_VALUE ? undefined : next)
      }
    />
  );
}
