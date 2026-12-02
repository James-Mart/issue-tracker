import type { ExecutionGate } from "@server/schemas";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  gateForStartImplementation,
  START_IMPLEMENTATION_OPTIONS,
  startImplementationSlug,
} from "../lib/start-implementation-options";

/** "Start implementation automatically", choosing the execution gate it stores. */
export function StartImplementationSelect({
  id,
  testId,
  value,
  disabled,
  onChange,
}: {
  id: string;
  testId: string;
  value: ExecutionGate;
  disabled: boolean;
  onChange: (gate: ExecutionGate) => void;
}) {
  return (
    <Select
      value={startImplementationSlug(value)}
      disabled={disabled}
      onValueChange={(slug) => onChange(gateForStartImplementation(slug))}
    >
      <SelectTrigger id={id} data-testid={testId}>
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
  );
}
