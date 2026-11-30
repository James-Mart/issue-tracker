import { useAgentModelsQuery } from "@/features/agents/api/queries";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils/cn";

const PINNED_PLANNER_VALUE = "__pinned__";

/** Model for a planning run the human drives. `undefined` keeps the planner's pinned model. */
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
  const { data, isLoading } = useAgentModelsQuery();
  const models = data?.models ?? [];

  return (
    <Select
      value={value ?? PINNED_PLANNER_VALUE}
      disabled={disabled || isLoading}
      onValueChange={(next) =>
        onChange(next === PINNED_PLANNER_VALUE ? undefined : next)
      }
    >
      <SelectTrigger
        id={id}
        aria-label="Planner model"
        data-testid="planner-model"
        className={cn("h-8 w-auto min-w-[12rem] gap-2 px-2.5 font-mono text-xs touch:h-11", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={PINNED_PLANNER_VALUE}>Default planner</SelectItem>
        {models.map((model) => (
          <SelectItem key={model.id} value={model.id}>
            {model.displayName ?? model.id}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
