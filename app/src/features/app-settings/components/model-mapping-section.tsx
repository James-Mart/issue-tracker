import { useCallback, useState, type ReactNode } from "react";
import { PinSelect, StoredPinMarker } from "@/components/pin-select";
import { Button } from "@/components/ui/button";
import { formControlSurface } from "@/components/ui/form-surfaces";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  SETTINGS_HEADING_CLASS,
  SettingsCard,
} from "@/features/issues/components/detail-section";
import { useIsMobile } from "@/hooks/use-mobile";
import { storedPinSummary, type StoredPinSummary } from "@/lib/model-pins";
import { cn } from "@/lib/utils/cn";
import type { DiscriminatorCell } from "@server/discriminator";
import {
  implementLevels,
  planLevels,
  type ImplementLevel,
  type PlanLevel,
} from "@server/discriminator-levels";
import {
  useResetDiscriminatorMatrix,
  useSetDiscriminatorCell,
} from "../api/mutations";
import { useDiscriminatorQuery, useModelPinsQuery } from "../api/queries";
import { ModelMappingResetDialog } from "./model-mapping-reset-dialog";
import { settingsQueryPlaceholder } from "./settings-query-placeholder";

type MatrixId = "implement" | "plan";

type Axis<T extends string> = { id: T; label: string };

type ColumnAxis<T extends string> = Axis<T> & { level: string };

type CellSummaryLookup = (key: string) => StoredPinSummary | null;

function labeledAxes<T extends string>(
  ids: readonly T[],
  labelFor: Record<T, string>,
): Axis<T>[] {
  return ids.map((id) => ({ id, label: labelFor[id] }));
}

function labeledColumns<T extends string>(
  ids: readonly T[],
  labelFor: Record<T, string>,
): ColumnAxis<T>[] {
  return labeledAxes(ids, labelFor).map((axis) => ({
    ...axis,
    level: axis.id.slice(0, 1).toUpperCase() + axis.id.slice(1),
  }));
}

const IMPLEMENT_ROWS = labeledAxes(implementLevels, {
  low: "Judgment low",
  mid: "Judgment mid",
  high: "Judgment high",
} satisfies Record<ImplementLevel, string>);

const IMPLEMENT_COLUMNS = labeledColumns(implementLevels, {
  low: "Verification low",
  mid: "Verification mid",
  high: "Verification high",
} satisfies Record<ImplementLevel, string>);

const PLAN_ROWS = labeledAxes(planLevels, {
  low: "Novelty low",
  high: "Novelty high",
} satisfies Record<PlanLevel, string>);

const PLAN_COLUMNS = labeledColumns(planLevels, {
  low: "Blast radius low",
  high: "Blast radius high",
} satisfies Record<PlanLevel, string>);

const IMPLEMENT_COLUMN_AXIS = "Verification difficulty";
const PLAN_COLUMN_AXIS = "Blast radius";

function isPlanInDoubtCell(
  matrix: MatrixId,
  row: string,
  column: string,
): boolean {
  return matrix === "plan" && row === "high" && column === "high";
}

function cellAriaLabel(
  rowLabel: string,
  columnLabel: string,
  cellKey: string,
  summary: StoredPinSummary | null,
): string {
  if (summary?.unavailableReason) {
    return `${rowLabel}, ${columnLabel}, ${cellKey}, unavailable: ${summary.unavailableReason}`;
  }
  if (summary?.resolvesTo) {
    return `${rowLabel}, ${columnLabel}, ${summary.storedId} resolves to ${summary.resolvesTo}`;
  }
  return `${rowLabel}, ${columnLabel}, ${cellKey}`;
}

type CellPending = { matrix: MatrixId; row: string; column: string } | undefined;

function pendingCell(
  pending: { matrix: string; row: string; column: string } | undefined,
): CellPending {
  if (!pending) return undefined;
  if (pending.matrix !== "implement" && pending.matrix !== "plan") {
    return undefined;
  }
  return { matrix: pending.matrix, row: pending.row, column: pending.column };
}

function isCellPickDisabled(
  matrix: MatrixId,
  row: string,
  column: string,
  pending: CellPending,
  resetLocked: boolean,
): boolean {
  return (
    resetLocked ||
    (pending?.matrix === matrix &&
      pending.row === row &&
      pending.column === column)
  );
}

type MatrixCellShared = {
  matrix: MatrixId;
  row: string;
  column: string;
  rowLabel: string;
  columnLabel: string;
  cell: DiscriminatorCell;
  summary: StoredPinSummary | null;
  inDoubt: boolean;
  disabled: boolean;
};

export function ModelMappingSection() {
  const query = useDiscriminatorQuery();
  const pinsQuery = useModelPinsQuery();
  const setCell = useSetDiscriminatorCell();
  const resetMatrix = useResetDiscriminatorMatrix();
  const [confirmReset, setConfirmReset] = useState<{
    matrix: "implement" | "plan";
    title: string;
  } | null>(null);
  const cellSummary = useCallback<CellSummaryLookup>(
    (key) => storedPinSummary(key, pinsQuery.data),
    [pinsQuery.data],
  );
  const placeholder = settingsQueryPlaceholder(query, "Loading model mapping…");
  if (placeholder || !query.data) return placeholder;
  const data = query.data;

  const pending = pendingCell(
    setCell.isPending ? setCell.variables : undefined,
  );
  const resetLocked = resetMatrix.isPending;

  return (
    <section
      className="flex w-full min-w-0 flex-col gap-4"
      data-testid="model-mapping-section"
    >
      <header>
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          Model mapping
        </h2>
        <p className="mt-1 max-w-[72ch] text-sm text-muted-foreground">
          Discriminator cells reference model pins. Only available pins appear
          in pickers; cells holding unavailable pins stay marked until you
          remap them.
        </p>
      </header>
      <MatrixCard
        title="Implement"
        description="Judgment × verification difficulty"
        matrix="implement"
        columnAxis={IMPLEMENT_COLUMN_AXIS}
        rows={IMPLEMENT_ROWS}
        columns={IMPLEMENT_COLUMNS}
        cellAt={(row, column) => data.implement[row][column]}
        cellSummary={cellSummary}
        pending={pending}
        resetLocked={resetLocked}
        cellWritePending={setCell.isPending}
        resetPending={
          resetMatrix.isPending && resetMatrix.variables?.matrix === "implement"
        }
        onReset={(title) => setConfirmReset({ matrix: "implement", title })}
        onPick={(row, column, value) =>
          setCell.mutate({ matrix: "implement", row, column, value })
        }
      />
      <MatrixCard
        title="Plan"
        description="Novelty × blast radius"
        matrix="plan"
        columnAxis={PLAN_COLUMN_AXIS}
        rows={PLAN_ROWS}
        columns={PLAN_COLUMNS}
        cellAt={(row, column) => data.plan[row][column]}
        cellSummary={cellSummary}
        pending={pending}
        resetLocked={resetLocked}
        cellWritePending={setCell.isPending}
        resetPending={
          resetMatrix.isPending && resetMatrix.variables?.matrix === "plan"
        }
        onReset={(title) => setConfirmReset({ matrix: "plan", title })}
        onPick={(row, column, value) =>
          setCell.mutate({ matrix: "plan", row, column, value })
        }
      />
      {confirmReset ? (
        <ModelMappingResetDialog
          matrixTitle={confirmReset.title}
          open
          pending={resetMatrix.isPending}
          onOpenChange={(open) => {
            if (!open) setConfirmReset(null);
          }}
          onConfirm={() => {
            const { matrix } = confirmReset;
            resetMatrix.mutate(
              { matrix },
              { onSuccess: () => setConfirmReset(null) },
            );
          }}
        />
      ) : null}
    </section>
  );
}

function MatrixCard<R extends string, C extends string>({
  title,
  description,
  matrix,
  columnAxis,
  rows,
  columns,
  cellAt,
  cellSummary,
  pending,
  resetLocked,
  cellWritePending,
  resetPending,
  onReset,
  onPick,
}: {
  title: string;
  description: string;
  matrix: MatrixId;
  columnAxis: string;
  rows: Axis<R>[];
  columns: ColumnAxis<C>[];
  cellAt: (row: R, column: C) => DiscriminatorCell;
  cellSummary: CellSummaryLookup;
  pending: CellPending;
  resetLocked: boolean;
  cellWritePending: boolean;
  resetPending: boolean;
  onReset: (title: string) => void;
  onPick: (row: R, column: C, value: string) => void;
}) {
  const controlsLocked = cellWritePending || resetLocked;
  return (
    <SettingsCard
      title={title}
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={controlsLocked}
          data-testid={`model-mapping-reset-${matrix}`}
          onClick={() => onReset(title)}
        >
          {resetPending ? "Resetting…" : "Reset to defaults"}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-muted-foreground">{description}</p>
      <MatrixGrid
        matrix={matrix}
        columnAxis={columnAxis}
        rows={rows}
        columns={columns}
        cellAt={cellAt}
        cellSummary={cellSummary}
        pending={pending}
        resetLocked={resetLocked}
        onPick={onPick}
      />
    </SettingsCard>
  );
}

type MatrixGridProps<R extends string, C extends string> = {
  matrix: MatrixId;
  columnAxis: string;
  rows: Axis<R>[];
  columns: ColumnAxis<C>[];
  cellAt: (row: R, column: C) => DiscriminatorCell;
  cellSummary: CellSummaryLookup;
  pending: CellPending;
  resetLocked: boolean;
  onPick: (row: R, column: C, value: string) => void;
};

function MatrixGrid<R extends string, C extends string>(
  props: MatrixGridProps<R, C>,
) {
  const isMobile = useIsMobile();
  if (isMobile) return <PhoneMatrixGrid {...props} />;
  const { columnAxis: _columnAxis, ...desktopProps } = props;
  return <DesktopMatrixGrid {...desktopProps} />;
}

function DesktopMatrixGrid<R extends string, C extends string>({
  matrix,
  rows,
  columns,
  cellAt,
  cellSummary,
  pending,
  resetLocked,
  onPick,
}: Omit<MatrixGridProps<R, C>, "columnAxis">) {
  return (
    <div className="min-w-0 overflow-x-auto">
      <div
        className="grid w-max min-w-full items-start gap-2"
        style={{
          gridTemplateColumns: `auto repeat(${columns.length}, minmax(max-content, 1fr))`,
        }}
      >
        <div />
        {columns.map((column) => (
          <p
            key={column.id}
            className={cn(SETTINGS_HEADING_CLASS, "px-3 text-center")}
          >
            {column.label}
          </p>
        ))}
        <MatrixDataRows
          rows={rows}
          columns={columns}
          rowLabelClassName={cn(
            SETTINGS_HEADING_CLASS,
            "flex min-h-9 items-center justify-end pr-3 text-right leading-tight",
          )}
          renderCell={(row, column) => (
            <MatrixCell
              {...cellShared({
                matrix,
                row,
                column,
                cell: cellAt(row.id, column.id),
                cellSummary,
                pending,
                resetLocked,
              })}
              onValueChange={(value) => onPick(row.id, column.id, value)}
            />
          )}
        />
      </div>
    </div>
  );
}

function PhoneMatrixGrid<R extends string, C extends string>({
  matrix,
  columnAxis,
  rows,
  columns,
  cellAt,
  cellSummary,
  pending,
  resetLocked,
  onPick,
}: MatrixGridProps<R, C>) {
  const [editing, setEditing] = useState<{ row: R; column: C } | null>(null);
  const editingRow = rows.find((row) => row.id === editing?.row);
  const editingColumn = columns.find((column) => column.id === editing?.column);
  const editingTarget =
    editingRow && editingColumn
      ? {
          row: editingRow,
          column: editingColumn,
          cell: cellAt(editingRow.id, editingColumn.id),
        }
      : null;

  return (
    <>
      <div className="min-w-0 overflow-x-auto">
        <div
          className="grid w-full items-start gap-1"
          style={{
            gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(0, 1fr))`,
          }}
        >
          <PhoneColumnHeadings axis={columnAxis} columns={columns} />
          <MatrixDataRows
            rows={rows}
            columns={columns}
            rowLabelClassName={cn(
              SETTINGS_HEADING_CLASS,
              "flex min-h-11 items-center justify-end pr-1 text-right leading-tight tracking-normal",
            )}
            renderCell={(row, column) => (
              <MatrixPhoneCell
                {...cellShared({
                  matrix,
                  row,
                  column,
                  cell: cellAt(row.id, column.id),
                  cellSummary,
                  pending,
                  resetLocked,
                })}
                onOpen={() => setEditing({ row: row.id, column: column.id })}
              />
            )}
          />
        </div>
      </div>
      {editingTarget ? (
        <MatrixCellSheet
          title={`${editingTarget.row.label} · ${editingTarget.column.label}`}
          cell={editingTarget.cell}
          inDoubt={isPlanInDoubtCell(
            matrix,
            editingTarget.row.id,
            editingTarget.column.id,
          )}
          disabled={isCellPickDisabled(
            matrix,
            editingTarget.row.id,
            editingTarget.column.id,
            pending,
            resetLocked,
          )}
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          onPick={(value) => {
            onPick(editingTarget.row.id, editingTarget.column.id, value);
            setEditing(null);
          }}
        />
      ) : null}
    </>
  );
}

function MatrixDataRows<R extends string, C extends string>({
  rows,
  columns,
  rowLabelClassName,
  renderCell,
}: {
  rows: Axis<R>[];
  columns: Axis<C>[];
  rowLabelClassName: string;
  renderCell: (row: Axis<R>, column: Axis<C>) => ReactNode;
}) {
  return rows.map((row) => (
    <div className="contents" key={row.id}>
      <p className={rowLabelClassName}>{row.label}</p>
      {columns.map((column) => (
        <div className="contents" key={column.id}>
          {renderCell(row, column)}
        </div>
      ))}
    </div>
  ));
}

function cellShared<R extends string, C extends string>({
  matrix,
  row,
  column,
  cell,
  cellSummary,
  pending,
  resetLocked,
}: {
  matrix: MatrixId;
  row: Axis<R>;
  column: Axis<C>;
  cell: DiscriminatorCell;
  cellSummary: CellSummaryLookup;
  pending: CellPending;
  resetLocked: boolean;
}): MatrixCellShared {
  return {
    matrix,
    row: row.id,
    column: column.id,
    rowLabel: row.label,
    columnLabel: column.label,
    cell,
    summary: cellSummary(cell.key),
    inDoubt: isPlanInDoubtCell(matrix, row.id, column.id),
    disabled: isCellPickDisabled(
      matrix,
      row.id,
      column.id,
      pending,
      resetLocked,
    ),
  };
}

function PhoneColumnHeadings<C extends string>({
  axis,
  columns,
}: {
  axis: string;
  columns: ColumnAxis<C>[];
}) {
  return (
    <>
      <div />
      <p
        className={cn(SETTINGS_HEADING_CLASS, "pb-0.5 text-center")}
        style={{ gridColumn: `2 / span ${columns.length}` }}
      >
        {axis}
      </p>
      <div />
      {columns.map((column) => (
        <p key={column.id} className={cn(SETTINGS_HEADING_CLASS, "text-center")}>
          {column.level}
        </p>
      ))}
    </>
  );
}

function MatrixCell({
  matrix,
  row,
  column,
  rowLabel,
  columnLabel,
  cell,
  summary,
  inDoubt,
  disabled,
  onValueChange,
}: MatrixCellShared & { onValueChange: (value: string) => void }) {
  return (
    <MatrixCellWithInDoubt inDoubt={inDoubt}>
      <PinSelect
        value={cell.key}
        onChange={onValueChange}
        disabled={disabled}
        aria-label={cellAriaLabel(rowLabel, columnLabel, cell.key, summary)}
        data-testid={`model-mapping-cell-${matrix}-${row}-${column}`}
        className="w-full"
      />
    </MatrixCellWithInDoubt>
  );
}

function MatrixPhoneCell({
  matrix,
  row,
  column,
  rowLabel,
  columnLabel,
  cell,
  summary,
  inDoubt,
  disabled,
  onOpen,
}: MatrixCellShared & { onOpen: () => void }) {
  const isUnavailable =
    summary !== null && summary.unavailableReason !== null;

  return (
    <MatrixCellWithInDoubt inDoubt={inDoubt}>
      <button
        type="button"
        disabled={disabled}
        aria-label={cellAriaLabel(rowLabel, columnLabel, cell.key, summary)}
        aria-haspopup="dialog"
        data-testid={`model-mapping-cell-${matrix}-${row}-${column}`}
        data-pin-unavailable={isUnavailable ? "true" : undefined}
        title={summary?.title ?? cell.key}
        onClick={onOpen}
        className={cn(
          formControlSurface,
          "flex min-h-11 w-full min-w-0 flex-col items-stretch justify-center gap-0.5 rounded-md px-1.5 py-1.5 text-left",
          isUnavailable && "border-[hsl(var(--warning)/0.5)]",
        )}
      >
        {summary ? (
          <StoredPinMarker
            summary={summary}
            className="text-[11px] leading-tight"
          />
        ) : (
          <span className="block min-w-0 truncate font-mono text-[11px] leading-tight tabular-nums text-foreground">
            {cell.key}
          </span>
        )}
      </button>
    </MatrixCellWithInDoubt>
  );
}

function MatrixCellWithInDoubt({
  inDoubt,
  children,
}: {
  inDoubt: boolean;
  children: ReactNode;
}) {
  if (!inDoubt) return children;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {children}
      <InDoubtFallback />
    </div>
  );
}

function MatrixCellSheet({
  title,
  cell,
  inDoubt,
  disabled,
  onOpenChange,
  onPick,
}: {
  title: string;
  cell: DiscriminatorCell;
  inDoubt: boolean;
  disabled: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (value: string) => void;
}) {
  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        dismissAffordance="bottom-handle"
        data-testid="model-mapping-cell-sheet"
        className="max-h-[85vh]"
        aria-label={title}
      >
        <SheetHeader className="space-y-1 text-left">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {inDoubt
              ? "In-doubt fallback. Choose an available model pin."
              : "Choose an available model pin."}
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4">
          <PinSelect
            value={cell.key}
            onChange={onPick}
            disabled={disabled}
            aria-label={title}
            className="min-h-11 w-full"
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function InDoubtFallback() {
  return (
    <span className={cn(SETTINGS_HEADING_CLASS, "leading-tight")}>
      In-doubt fallback
    </span>
  );
}
