import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useModelPinsQuery } from "@/features/app-settings/api/queries";
import {
  availablePins,
  inspectStoredPin,
  summarizeStoredPin,
  type StoredPinSummary,
} from "@/lib/model-pins";
import { cn } from "@/lib/utils/cn";

export type PinSelectProps = {
  value: string;
  onChange: (pinId: string) => void;
  disabled?: boolean;
  excludePinId?: string;
  id?: string;
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
};

const PIN_ID_CLASS = "font-mono text-xs tabular-nums";

function StoredPinMarker({ summary }: { summary: StoredPinSummary }) {
  const unavailable = summary.unavailableReason !== null;
  if (!unavailable && summary.resolvesTo === undefined) {
    return (
      <span className={cn("min-w-0 truncate", PIN_ID_CLASS)}>
        {summary.storedId}
      </span>
    );
  }

  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-left">
      {unavailable ? (
        <AlertTriangle
          className="h-3.5 w-3.5 shrink-0 [color:hsl(var(--warning))]"
          aria-hidden="true"
        />
      ) : null}
      <span
        className={cn(
          "truncate",
          PIN_ID_CLASS,
          unavailable ? "[color:hsl(var(--warning))]" : "text-foreground",
        )}
      >
        {summary.storedId}
      </span>
      {summary.resolvesTo !== undefined ? (
        <span className={cn("truncate text-muted-foreground", PIN_ID_CLASS)}>
          {`-> ${summary.resolvesTo}`}
        </span>
      ) : null}
      {unavailable ? (
        <span className="text-[11px] [color:hsl(var(--warning))]">
          <span className="sr-only">Unavailable: </span>
          {`· ${summary.unavailableReason}`}
        </span>
      ) : null}
    </span>
  );
}

export function PinSelect({
  value,
  onChange,
  disabled = false,
  excludePinId,
  id,
  placeholder = "Select a pin",
  className,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: PinSelectProps) {
  const { data, isLoading } = useModelPinsQuery();
  const available = data ? availablePins(data, excludePinId) : [];
  const stored = data ? inspectStoredPin(value, data) : null;
  const summary =
    stored && stored.kind !== "empty" ? summarizeStoredPin(stored) : null;

  const isUnavailable = summary !== null && summary.unavailableReason !== null;
  const showStoredDisabledItem =
    stored !== null &&
    (stored.kind === "retired" || stored.kind === "unavailable");

  let triggerContent: ReactNode;
  if (summary) {
    triggerContent = <StoredPinMarker summary={summary} />;
  } else if (stored?.kind !== "empty" && value) {
    triggerContent = (
      <span className={cn("min-w-0 truncate", PIN_ID_CLASS)}>{value}</span>
    );
  }

  return (
    <Select
      value={value}
      onValueChange={onChange}
      disabled={disabled || isLoading || available.length === 0}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        data-testid={dataTestId}
        data-pin-unavailable={isUnavailable ? "true" : undefined}
        title={summary?.title ?? (value || undefined)}
        className={cn(
          "h-auto min-h-9 gap-2 whitespace-normal py-1.5 text-xs [&>span]:line-clamp-none [&>span]:min-w-0 [&>svg]:shrink-0",
          isUnavailable && "border-[hsl(var(--warning)/0.5)]",
          className,
        )}
      >
        <SelectValue placeholder={isLoading ? "Loading pins…" : placeholder}>
          {triggerContent}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {showStoredDisabledItem && summary ? (
          <>
            <SelectItem value={value} disabled>
              <StoredPinMarker summary={summary} />
            </SelectItem>
            {available.length > 0 ? <SelectSeparator /> : null}
          </>
        ) : null}
        {available.map((pin) => {
          const nickname = pin.nickname?.trim();
          return (
            <SelectItem key={pin.id} value={pin.id}>
              {nickname ? (
                <span className="inline-flex items-baseline gap-2">
                  <span>{nickname}</span>
                  <span className={cn("text-muted-foreground", PIN_ID_CLASS)}>
                    {pin.id}
                  </span>
                </span>
              ) : (
                <span className={PIN_ID_CLASS}>{pin.id}</span>
              )}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
