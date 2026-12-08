import {
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { ShellInlineFault } from "@/app/shell-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  SETTINGS_HEADING_CLASS,
  SettingsCard,
} from "@/features/issues/components/detail-section";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatPinUnavailableMarker } from "@/lib/model-pins";
import { cn } from "@/lib/utils/cn";
import type {
  PinAvailability,
  PinParam,
  PinView,
  RetiredBuiltIn,
} from "@server/services/model-pins";
import {
  useRefreshModelPinsCatalog,
  useResetBuiltInPinOverride,
} from "../api/mutations";
import { useModelPinsCatalogQuery, useModelPinsQuery } from "../api/queries";
import { formatSettingsTimestamp } from "../lib/format-timestamp";
import type { PinEditorTarget } from "../lib/pin-draft";
import { ModelPinDeleteDialog } from "./model-pin-delete-dialog";
import { ModelPinEditorDialog } from "./model-pin-editor-dialog";
import { settingsQueryPlaceholder } from "./settings-query-placeholder";

const ORIGIN_BADGE_CLASS =
  "shrink-0 gap-1 px-1.5 py-0.5 font-mono text-[10px] uppercase leading-none tracking-[0.06em]";

const TABLE_HEAD_CELL_CLASS = cn(
  SETTINGS_HEADING_CLASS,
  "px-3 py-2 text-left font-normal whitespace-nowrap",
);

const TABLE_BODY_CELL_CLASS = "h-10 px-3 py-1.5 align-middle";

const DESKTOP_COLS_DEFAULT = [
  "w-[25%]",
  "w-[10%]",
  "w-[12%]",
  undefined,
  "w-[60px]",
  "w-[88px]",
] as const;

const DESKTOP_COLS_WITH_STATUS = [
  "w-[23%]",
  "w-[9%]",
  "w-[11%]",
  undefined,
  "w-[195px]",
  "w-[88px]",
] as const;

function pinRowDisplay(
  pin: PinView,
  baseModelNames: ReadonlyMap<string, string>,
): { nickname: string | undefined; baseModelLabel: string } {
  const trimmed = pin.nickname?.trim();
  return {
    nickname: trimmed ? trimmed : undefined,
    baseModelLabel: baseModelNames.get(pin.baseModel) ?? pin.baseModel,
  };
}

function TruncatedText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("block min-w-0 truncate", className)}>{text}</span>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

function PinOriginBadge({ pin }: { pin: PinView }) {
  if (pin.builtIn) {
    return (
      <Badge
        variant="secondary"
        className={cn(
          ORIGIN_BADGE_CLASS,
          pin.overridden ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
        {pin.overridden ? "OVERRIDDEN" : "BUILT-IN"}
      </Badge>
    );
  }
  return (
    <Badge
      variant="secondary"
      className={cn(ORIGIN_BADGE_CLASS, "text-muted-foreground")}
    >
      SETTINGS
    </Badge>
  );
}

function PinParamChips({ params }: { params: readonly PinParam[] }) {
  if (params.length === 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {params.map((param) => (
        <span
          key={param.id}
          className="inline-flex items-center gap-1 rounded border border-border bg-secondary/50 px-1.5 py-0.5 font-mono text-[11px] leading-none tabular-nums whitespace-nowrap"
        >
          <span className="text-muted-foreground">{param.id}</span>
          <span className="text-foreground">{param.value}</span>
        </span>
      ))}
    </div>
  );
}

function PinUnavailableStatus({
  availability,
}: {
  availability: Extract<PinAvailability, { state: "unavailable" }>;
}) {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1 text-xs leading-tight [color:hsl(var(--warning))]">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <TruncatedText text={formatPinUnavailableMarker(availability)} />
    </span>
  );
}

type PinRowActionProps = {
  resettingPinId: string | undefined;
  onResetOverride: (id: string) => void;
  /** Absent until the catalog loads; the editor needs its parameters. */
  onEdit: ((pin: PinView) => void) | undefined;
  onDelete: (pinId: string) => void;
};

function PinRowActions({
  pin,
  resettingPinId,
  onResetOverride,
  onEdit,
  onDelete,
}: PinRowActionProps & { pin: PinView }) {
  const resetPending = resettingPinId === pin.id;
  const editLabel = pin.builtIn ? "Override built-in" : "Edit pin";
  return (
    <>
      {pin.builtIn && pin.overridden ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Reset ${pin.id} to built-in`}
              data-testid={`model-pin-reset-${pin.id}`}
              disabled={resetPending}
              onClick={() => onResetOverride(pin.id)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Reset to built-in</TooltipContent>
        </Tooltip>
      ) : null}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`${editLabel} ${pin.id}`}
            data-testid={`model-pin-edit-${pin.id}`}
            disabled={!onEdit}
            onClick={onEdit && (() => onEdit(pin))}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{editLabel}</TooltipContent>
      </Tooltip>
      {!pin.builtIn ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete pin ${pin.id}`}
              data-testid={`model-pin-delete-${pin.id}`}
              onClick={() => onDelete(pin.id)}
            >
              <Trash2
                className="h-3.5 w-3.5 text-destructive"
                aria-hidden="true"
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Delete pin</TooltipContent>
        </Tooltip>
      ) : null}
    </>
  );
}

function PinTableFrame({
  testId,
  colgroup,
  headers,
  children,
}: {
  testId: string;
  colgroup: ReactNode;
  headers: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-md border border-border">
      <table
        className="w-full table-fixed border-collapse"
        data-testid={testId}
      >
        {colgroup}
        <thead>
          <tr className="border-b border-border">{headers}</tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

function DesktopPinTable({
  pins,
  baseModelNames,
  ...actions
}: PinRowActionProps & {
  pins: readonly PinView[];
  baseModelNames: ReadonlyMap<string, string>;
}) {
  const hasUnavailable = pins.some(
    (pin) => pin.availability.state === "unavailable",
  );
  const cols = hasUnavailable ? DESKTOP_COLS_WITH_STATUS : DESKTOP_COLS_DEFAULT;

  return (
    <PinTableFrame
      testId="model-pins-table"
      colgroup={
        <colgroup>
          {cols.map((widthClass, index) => (
            <col key={index} className={widthClass} />
          ))}
        </colgroup>
      }
      headers={
        <>
          <th scope="col" className={TABLE_HEAD_CELL_CLASS}>
            Pin id
          </th>
          <th scope="col" className={TABLE_HEAD_CELL_CLASS}>
            Nickname
          </th>
          <th scope="col" className={TABLE_HEAD_CELL_CLASS}>
            Base model
          </th>
          <th scope="col" className={TABLE_HEAD_CELL_CLASS}>
            Parameters
          </th>
          <th scope="col" className={TABLE_HEAD_CELL_CLASS}>
            Status
          </th>
          <th scope="col" className={cn(TABLE_HEAD_CELL_CLASS, "text-right")}>
            Actions
          </th>
        </>
      }
    >
      {pins.map((pin) => {
        const { nickname, baseModelLabel } = pinRowDisplay(pin, baseModelNames);
        return (
          <tr key={pin.id} data-testid={`model-pin-row-${pin.id}`}>
            <td className={TABLE_BODY_CELL_CLASS}>
              <div className="flex min-w-0 items-center gap-2">
                <TruncatedText
                  text={pin.id}
                  className="font-mono text-xs text-foreground"
                />
                <PinOriginBadge pin={pin} />
              </div>
            </td>
            <td className={TABLE_BODY_CELL_CLASS}>
              {nickname ? (
                <TruncatedText
                  text={nickname}
                  className="text-xs text-foreground"
                />
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              )}
            </td>
            <td className={TABLE_BODY_CELL_CLASS}>
              <TruncatedText
                text={baseModelLabel}
                className="text-xs text-foreground"
              />
            </td>
            <td className={TABLE_BODY_CELL_CLASS}>
              <PinParamChips params={pin.params} />
            </td>
            <td className={TABLE_BODY_CELL_CLASS}>
              {pin.availability.state === "unavailable" ? (
                <PinUnavailableStatus availability={pin.availability} />
              ) : null}
            </td>
            <td className={cn(TABLE_BODY_CELL_CLASS, "text-right")}>
              <div className="inline-flex items-center justify-end gap-1">
                <PinRowActions pin={pin} {...actions} />
              </div>
            </td>
          </tr>
        );
      })}
    </PinTableFrame>
  );
}

function PhonePinList({
  pins,
  baseModelNames,
  ...actions
}: PinRowActionProps & {
  pins: readonly PinView[];
  baseModelNames: ReadonlyMap<string, string>;
}) {
  return (
    <ul
      className="divide-y divide-border"
      data-testid="model-pins-phone-list"
    >
      {pins.map((pin) => {
        const { nickname, baseModelLabel } = pinRowDisplay(pin, baseModelNames);
        return (
          <li
            key={pin.id}
            data-testid={`model-pin-row-${pin.id}`}
            className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <div className="flex max-w-full min-w-0 items-center gap-2">
                <TruncatedText
                  text={pin.id}
                  className="font-mono text-xs font-medium text-foreground"
                />
                <PinOriginBadge pin={pin} />
              </div>
              {pin.availability.state === "unavailable" ? (
                <PinUnavailableStatus availability={pin.availability} />
              ) : null}
            </div>
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              <span
                className={cn(
                  "min-w-0 truncate",
                  nickname
                    ? "font-medium text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {nickname ?? "—"}
              </span>
              <span
                className="shrink-0 text-muted-foreground"
                aria-hidden="true"
              >
                ·
              </span>
              <span className="min-w-0 truncate text-muted-foreground">
                {baseModelLabel}
              </span>
            </div>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <PinParamChips params={pin.params} />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <PinRowActions pin={pin} {...actions} />
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function RetiredPinId({ id }: { id: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <TruncatedText
        text={id}
        className="font-mono text-xs text-muted-foreground"
      />
      <Badge
        variant="secondary"
        className={cn(ORIGIN_BADGE_CLASS, "text-muted-foreground")}
      >
        RETIRED
      </Badge>
    </div>
  );
}

function RetiredResolvesTo({ resolvesTo }: { resolvesTo: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <ArrowRight
        className="h-3 w-3 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <TruncatedText
        text={resolvesTo}
        className="font-mono text-xs text-foreground"
      />
    </div>
  );
}

function RetiredBuiltInsGroup({
  retired,
  isMobile,
}: {
  retired: readonly RetiredBuiltIn[];
  isMobile: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (retired.length === 0) return null;

  return (
    <div className="mt-3 border-t border-border pt-3">
      <button
        type="button"
        aria-expanded={open}
        data-testid="model-pins-retired-toggle"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-sm font-mono text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 touch:min-h-11"
      >
        <ChevronRight
          className={cn(
            "h-3.5 w-3.5 shrink-0 transition-transform duration-150",
            open && "rotate-90",
          )}
          aria-hidden="true"
        />
        <span>Retired</span>
        <span className="tabular-nums">({retired.length})</span>
      </button>

      {open ? (
        <div className="mt-2">
          {isMobile ? (
            <ul
              className="divide-y divide-border rounded-md border border-border px-3"
              data-testid="model-pins-retired-phone-list"
            >
              {retired.map((entry) => (
                <li
                  key={entry.id}
                  data-testid={`model-pin-retired-row-${entry.id}`}
                  className="flex flex-col gap-1 py-2"
                >
                  <RetiredPinId id={entry.id} />
                  <RetiredResolvesTo resolvesTo={entry.resolvesTo} />
                </li>
              ))}
            </ul>
          ) : (
            <PinTableFrame
              testId="model-pins-retired-table"
              colgroup={
                <colgroup>
                  <col className="w-[45%]" />
                  <col className="w-[55%]" />
                </colgroup>
              }
              headers={
                <>
                  <th scope="col" className={TABLE_HEAD_CELL_CLASS}>
                    Pin id
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL_CLASS}>
                    Resolves to
                  </th>
                </>
              }
            >
              {retired.map((entry) => (
                <tr
                  key={entry.id}
                  data-testid={`model-pin-retired-row-${entry.id}`}
                >
                  <td className={TABLE_BODY_CELL_CLASS}>
                    <RetiredPinId id={entry.id} />
                  </td>
                  <td className={TABLE_BODY_CELL_CLASS}>
                    <RetiredResolvesTo resolvesTo={entry.resolvesTo} />
                  </td>
                </tr>
              ))}
            </PinTableFrame>
          )}
        </div>
      ) : null}
    </div>
  );
}

function CatalogLastRead({
  catalogFetchedAt,
}: {
  catalogFetchedAt: string | null;
}) {
  if (catalogFetchedAt === null) {
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="model-pins-catalog-status"
      >
        Last read <span className="font-mono text-foreground">Never</span>
      </p>
    );
  }
  const formatted = formatSettingsTimestamp(catalogFetchedAt, {
    includeTimeZone: true,
  });
  if (formatted === null) {
    return (
      <ShellInlineFault
        message={`Invalid catalog timestamp: ${catalogFetchedAt}`}
        hint="Refresh the catalog to write a valid timestamp."
      />
    );
  }
  return (
    <p
      className="text-sm text-muted-foreground"
      data-testid="model-pins-catalog-status"
    >
      Last read{" "}
      <time
        className="font-mono text-foreground tabular-nums"
        dateTime={catalogFetchedAt}
      >
        {formatted}
      </time>
    </p>
  );
}

export function ModelPinsSection() {
  const pinsQuery = useModelPinsQuery();
  const catalogQuery = useModelPinsCatalogQuery({
    enabled: pinsQuery.isSuccess,
  });
  const refreshCatalog = useRefreshModelPinsCatalog();
  const resetOverride = useResetBuiltInPinOverride();
  const isMobile = useIsMobile();
  const [editorTarget, setEditorTarget] = useState<PinEditorTarget | null>(
    null,
  );
  const [deletePinId, setDeletePinId] = useState<string | null>(null);

  const takenIds = useMemo(
    () =>
      new Set([
        ...(pinsQuery.data?.pins ?? []).map((pin) => pin.id),
        ...(pinsQuery.data?.retired ?? []).map((entry) => entry.id),
      ]),
    [pinsQuery.data],
  );

  const baseModelNames = useMemo(
    () =>
      new Map(
        (catalogQuery.data?.models ?? []).map((model) => [
          model.id,
          model.displayName,
        ]),
      ),
    [catalogQuery.data],
  );

  const placeholder = settingsQueryPlaceholder(pinsQuery, "Loading model pins…");
  if (placeholder) return placeholder;
  if (!pinsQuery.data) {
    throw new Error("Model pins query settled without data");
  }

  const { pins, retired, catalogFetchedAt } = pinsQuery.data;
  const catalog = catalogQuery.data;
  const rowActions: PinRowActionProps = {
    resettingPinId: resetOverride.isPending
      ? resetOverride.variables
      : undefined,
    onResetOverride: (id) => resetOverride.mutate(id),
    onEdit: catalog ? (pin) => setEditorTarget({ mode: "edit", pin }) : undefined,
    onDelete: (id) => setDeletePinId(id),
  };

  return (
    <section
      className="flex w-full min-w-0 flex-col gap-4"
      data-testid="model-pins-section"
    >
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Model pins
          </h2>
          <p className="mt-1 max-w-[72ch] text-sm text-muted-foreground">
            Named, complete parameter sets for one catalog model. Every model
            picker and mapping cell offers pins only; the pin id is the stored
            handle.
          </p>
        </div>
        <Button
          type="button"
          variant="current"
          size="sm"
          className="shrink-0"
          disabled={!catalog}
          data-testid="model-pins-new"
          onClick={() => setEditorTarget({ mode: "create" })}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          New pin
        </Button>
      </header>

      <SettingsCard
        title="Catalog"
        data-testid="model-pins-catalog-card"
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={refreshCatalog.isPending}
            data-testid="model-pins-refresh-catalog"
            onClick={() => refreshCatalog.mutate()}
          >
            {refreshCatalog.isPending ? "Refreshing…" : "Refresh catalog"}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <CatalogLastRead catalogFetchedAt={catalogFetchedAt} />
          {catalogQuery.error ? (
            <ShellInlineFault
              message={catalogQuery.error.message}
              hint="Base model display names are unavailable until the catalog loads."
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={catalogQuery.isFetching}
                  onClick={() => {
                    void catalogQuery.refetch();
                  }}
                >
                  Retry
                </Button>
              }
            />
          ) : null}
        </div>
      </SettingsCard>

      <SettingsCard title="Pins" data-testid="model-pins-card">
        {pins.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No model pins configured.
          </p>
        ) : isMobile ? (
          <PhonePinList
            pins={pins}
            baseModelNames={baseModelNames}
            {...rowActions}
          />
        ) : (
          <DesktopPinTable
            pins={pins}
            baseModelNames={baseModelNames}
            {...rowActions}
          />
        )}
        <RetiredBuiltInsGroup retired={retired} isMobile={isMobile} />
      </SettingsCard>

      {catalog ? (
        <ModelPinEditorDialog
          target={editorTarget}
          catalog={catalog}
          takenIds={takenIds}
          onClose={() => setEditorTarget(null)}
        />
      ) : null}

      <ModelPinDeleteDialog
        pinId={deletePinId}
        onClose={() => setDeletePinId(null)}
      />
    </section>
  );
}
