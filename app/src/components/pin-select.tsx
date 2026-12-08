import type { Ref } from "react";
import { AlertTriangle } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useModelPinsQuery } from "@/features/app-settings/api/queries";
import {
  availablePins,
  inspectStoredPin,
  summaryFromStored,
  type StoredPinSummary,
} from "@/lib/model-pins";
import { cn } from "@/lib/utils/cn";

export type PinSelectOption = {
  value: string;
  label: string;
};

export type PinSelectProps = {
  value: string;
  onChange: (pinId: string) => void;
  disabled?: boolean;
  excludePinId?: string;
  leadingOption?: PinSelectOption;
  triggerRef?: Ref<HTMLButtonElement>;
  id?: string;
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
};

const PIN_ID_CLASS = "font-mono text-xs tabular-nums";

export function PinUnavailableMarker({
  reason,
  tooltip = false,
  className,
}: {
  reason: string;
  tooltip?: boolean;
  className?: string;
}) {
  const label = <span className="min-w-0 truncate">{reason}</span>;
  return (
    <span
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-1 text-xs leading-tight [color:hsl(var(--warning))]",
        className,
      )}
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">Unavailable: </span>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{label}</TooltipTrigger>
          <TooltipContent>{reason}</TooltipContent>
        </Tooltip>
      ) : (
        label
      )}
    </span>
  );
}

function PinIdWithResolves({
  storedId,
  resolvesTo,
  idClassName,
}: {
  storedId: string;
  resolvesTo: string | undefined;
  idClassName: string;
}) {
  return (
    <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-left">
      <span className={cn("min-w-0 truncate", PIN_ID_CLASS, idClassName)}>
        {storedId}
      </span>
      {resolvesTo !== undefined ? (
        <span
          className={cn(
            "min-w-0 truncate text-muted-foreground",
            PIN_ID_CLASS,
          )}
        >
          {`-> ${resolvesTo}`}
        </span>
      ) : null}
    </span>
  );
}

export function StoredPinMarker({
  summary,
  className,
}: {
  summary: StoredPinSummary;
  className?: string;
}) {
  const { unavailableReason } = summary;
  if (unavailableReason === null && summary.resolvesTo === undefined) {
    return (
      <span className={cn("block min-w-0 truncate", PIN_ID_CLASS, className)}>
        {summary.storedId}
      </span>
    );
  }

  if (unavailableReason === null) {
    return (
      <PinIdWithResolves
        storedId={summary.storedId}
        resolvesTo={summary.resolvesTo}
        idClassName={cn("text-foreground", className)}
      />
    );
  }

  return (
    <span className="flex max-w-full min-w-0 flex-col items-start gap-0.5 text-left">
      <PinIdWithResolves
        storedId={summary.storedId}
        resolvesTo={summary.resolvesTo}
        idClassName={cn("[color:hsl(var(--warning))]", className)}
      />
      <PinUnavailableMarker reason={unavailableReason} />
    </span>
  );
}

export function PinSelect({
  value,
  onChange,
  disabled = false,
  excludePinId,
  leadingOption,
  triggerRef,
  id,
  placeholder = "Select a pin",
  className,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: PinSelectProps) {
  const { data, isLoading } = useModelPinsQuery();
  const available = data ? availablePins(data, excludePinId) : [];
  const activeLeading =
    leadingOption !== undefined && value === leadingOption.value
      ? leadingOption
      : undefined;
  const stored =
    data && !activeLeading ? inspectStoredPin(value, data) : null;
  const summary = summaryFromStored(stored);

  const isUnavailable = summary !== null && summary.unavailableReason !== null;
  const showStoredDisabledItem =
    stored !== null &&
    (stored.kind === "retired" || stored.kind === "unavailable");

  const triggerContent = activeLeading ? (
    <span className="block min-w-0 truncate text-sm">
      {activeLeading.label}
    </span>
  ) : summary ? (
    <StoredPinMarker summary={summary} />
  ) : stored?.kind !== "empty" && value ? (
    <span className={cn("block min-w-0 truncate", PIN_ID_CLASS)}>{value}</span>
  ) : undefined;

  const triggerTitle = activeLeading
    ? activeLeading.label
    : (summary?.title ?? (value || undefined));

  return (
    <Select
      value={value}
      onValueChange={onChange}
      disabled={
        disabled || isLoading || (!leadingOption && available.length === 0)
      }
    >
      <SelectTrigger
        ref={triggerRef}
        id={id}
        aria-label={ariaLabel}
        data-testid={dataTestId}
        data-pin-unavailable={isUnavailable ? "true" : undefined}
        title={triggerTitle}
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
            {leadingOption || available.length > 0 ? <SelectSeparator /> : null}
          </>
        ) : null}
        {leadingOption ? (
          <SelectItem value={leadingOption.value}>
            {leadingOption.label}
          </SelectItem>
        ) : null}
        {available.map((pin) => {
          const nickname = pin.nickname?.trim();
          return (
            <SelectItem key={pin.id} value={pin.id}>
              {nickname ? (
                <span className="flex flex-col text-left">
                  <span className="text-sm leading-snug text-foreground">
                    {nickname}
                  </span>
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
