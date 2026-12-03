import { AlertTriangle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ShellInlineFault, ShellLoadingState } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { formControlSurface } from "@/components/ui/form-surfaces";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { cn } from "@/lib/utils/cn";
import type { DiscriminatorCell, DiscriminatorView } from "@server/discriminator";
import {
  implementLevels,
  planLevels,
  type ImplementLevel,
  type PlanLevel,
} from "@server/discriminator-levels";
import { useResetDiscriminatorMatrix, useSetDiscriminatorCell } from "../api/mutations";
import { useDiscriminatorQuery } from "../api/queries";
import { ModelMappingResetDialog } from "./model-mapping-reset-dialog";

type MatrixId = "implement" | "plan";

type Axis<T extends string> = { id: T; label: string };

type ColumnAxis<T extends string> = Axis<T> & { level: string };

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

function isPlanInDoubtCell(matrix: MatrixId, row: string, column: string): boolean {
  return matrix === "plan" && row === "high" && column === "high";
}

/** Catalog display name, or the stored key when the catalog has no entry for it. */
function modelDisplayName(
  cell: DiscriminatorCell,
  options: DiscriminatorView["options"],
): string {
  return options.find((option) => option.key === cell.key)?.displayName ?? cell.key;
}

function cellAriaLabel(
  rowLabel: string,
  columnLabel: string,
  cell: DiscriminatorCell,
  displayName: string,
): string {
  return cell.unavailable
    ? `${rowLabel}, ${columnLabel}, ${cell.key}, not in catalog`
    : `${rowLabel}, ${columnLabel}, ${displayName}`;
}

/** Phone grid name. Composer 2.5 reads as Composer; the sheet shows the catalog name and slug. */
function phoneModelName(displayName: string): string {
  const withoutQualifier = displayName.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const family = withoutQualifier.replace(/^Claude\s+/, "");
  if (family === "Composer 2.5") return "Composer";
  return family;
}

type CellPending = { matrix: MatrixId; row: string; column: string } | undefined;

function pendingCell(
  pending: { matrix: string; row: string; column: string } | undefined,
): CellPending {
  if (!pending) return undefined;
  if (pending.matrix !== "implement" && pending.matrix !== "plan") return undefined;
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
    (pending?.matrix === matrix && pending.row === row && pending.column === column)
  );
}

type MatrixCellShared = {
  matrix: MatrixId;
  row: string;
  column: string;
  rowLabel: string;
  columnLabel: string;
  cell: DiscriminatorCell;
  options: DiscriminatorView["options"];
  inDoubt: boolean;
  disabled: boolean;
};

export function ModelMappingSection() {
  const query = useDiscriminatorQuery();
  const setCell = useSetDiscriminatorCell();
  const resetMatrix = useResetDiscriminatorMatrix();
  const [confirmReset, setConfirmReset] = useState<{
    matrix: "implement" | "plan";
    title: string;
  } | null>(null);
  const data = query.data;

  if (!data) {
    if (query.error) {
      return (
        <ShellInlineFault
          message={query.error.message}
          hint="Check the server, then reload."
          action={
            <Button
              variant="primary"
              disabled={query.isFetching}
              onClick={() => {
                void query.refetch();
              }}
            >
              Reload
            </Button>
          }
        />
      );
    }
    return <ShellLoadingState label="Loading model mapping…" />;
  }

  const pending = pendingCell(setCell.isPending ? setCell.variables : undefined);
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
          Models for the implement and auto-plan discriminators. A pick saves
          that cell, and a change from another tab shows up here.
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
        options={data.options}
        pending={pending}
        resetLocked={resetLocked}
        cellWritePending={setCell.isPending}
        resetPending={resetMatrix.isPending && resetMatrix.variables?.matrix === "implement"}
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
        options={data.options}
        pending={pending}
        resetLocked={resetLocked}
        cellWritePending={setCell.isPending}
        resetPending={resetMatrix.isPending && resetMatrix.variables?.matrix === "plan"}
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
  options,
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
  options: DiscriminatorView["options"];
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
        options={options}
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
  options: DiscriminatorView["options"];
  pending: CellPending;
  resetLocked: boolean;
  onPick: (row: R, column: C, value: string) => void;
};

function MatrixGrid<R extends string, C extends string>(props: MatrixGridProps<R, C>) {
  const isMobile = useIsMobile();
  if (isMobile) return <PhoneMatrixGrid {...props} />;
  return (
    <DesktopMatrixGrid
      matrix={props.matrix}
      rows={props.rows}
      columns={props.columns}
      cellAt={props.cellAt}
      options={props.options}
      pending={props.pending}
      resetLocked={props.resetLocked}
      onPick={props.onPick}
    />
  );
}

function DesktopMatrixGrid<R extends string, C extends string>({
  matrix,
  rows,
  columns,
  cellAt,
  options,
  pending,
  resetLocked,
  onPick,
}: Omit<MatrixGridProps<R, C>, "columnAxis">) {
  return (
    <div className="min-w-0 overflow-x-auto">
      <div
        className="grid w-max min-w-full items-center gap-2"
        style={{
          gridTemplateColumns: `auto repeat(${columns.length}, minmax(max-content, 1fr))`,
        }}
      >
        <div />
        {columns.map((column) => (
          <p key={column.id} className={cn(SETTINGS_HEADING_CLASS, "px-3 text-center")}>
            {column.label}
          </p>
        ))}
        <MatrixDataRows
          rows={rows}
          columns={columns}
          rowLabelClassName={cn(SETTINGS_HEADING_CLASS, "pr-3 text-right leading-tight")}
          renderCell={(row, column) => (
            <MatrixCell
              {...cellShared({
                matrix,
                row,
                column,
                cell: cellAt(row.id, column.id),
                options,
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
  options,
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
          className="grid w-full items-center gap-1"
          style={{
            gridTemplateColumns: `3rem repeat(${columns.length}, minmax(0, 1fr))`,
          }}
        >
          <PhoneColumnHeadings axis={columnAxis} columns={columns} />
          <MatrixDataRows
            rows={rows}
            columns={columns}
            rowLabelClassName={cn(
              SETTINGS_HEADING_CLASS,
              "pr-1 text-right leading-tight tracking-normal",
            )}
            renderCell={(row, column) => (
              <MatrixPhoneCell
                {...cellShared({
                  matrix,
                  row,
                  column,
                  cell: cellAt(row.id, column.id),
                  options,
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
          options={options}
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
  options,
  pending,
  resetLocked,
}: {
  matrix: MatrixId;
  row: Axis<R>;
  column: Axis<C>;
  cell: DiscriminatorCell;
  options: DiscriminatorView["options"];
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
    options,
    inDoubt: isPlanInDoubtCell(matrix, row.id, column.id),
    disabled: isCellPickDisabled(matrix, row.id, column.id, pending, resetLocked),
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
  options,
  inDoubt,
  disabled,
  onValueChange,
}: MatrixCellShared & { onValueChange: (value: string) => void }) {
  const displayName = modelDisplayName(cell, options);
  const primaryRow = inDoubt ? 2 : 1;
  const secondaryRow = inDoubt ? 3 : 2;
  const label = cellAriaLabel(rowLabel, columnLabel, cell, displayName);

  return (
    <Select value={cell.key} disabled={disabled} onValueChange={onValueChange}>
      <SelectTrigger
        aria-label={label}
        data-testid={`model-mapping-cell-${matrix}-${row}-${column}`}
        className={cn(
          "grid h-auto min-w-max grid-cols-[minmax(0,1fr)_auto] gap-x-3 whitespace-normal py-2 text-left [&>svg]:col-start-2",
          // The trigger icon is its own grid item, on the model-name row.
          primaryRow === 2 ? "[&>svg]:row-start-2" : "[&>svg]:row-start-1",
        )}
      >
        {inDoubt ? (
          <CellLine row={1}>
            <InDoubtFallback />
          </CellLine>
        ) : null}
        {cell.unavailable ? (
          <>
            <CellLine row={primaryRow} className="font-medium [color:hsl(var(--warning))]">
              {cell.key}
            </CellLine>
            <CellLine row={secondaryRow}>
              <NotInCatalog />
            </CellLine>
          </>
        ) : (
          <>
            <CellLine row={primaryRow} className="font-medium text-foreground">
              {displayName}
            </CellLine>
            <CellLine
              row={secondaryRow}
              className="font-mono text-xs text-muted-foreground"
            >
              {cell.key}
            </CellLine>
          </>
        )}
      </SelectTrigger>
      <SelectContent>
        <ModelSelectItems cell={cell} options={options} />
      </SelectContent>
    </Select>
  );
}

function MatrixPhoneCell({
  matrix,
  row,
  column,
  rowLabel,
  columnLabel,
  cell,
  options,
  inDoubt,
  disabled,
  onOpen,
}: MatrixCellShared & { onOpen: () => void }) {
  const displayName = modelDisplayName(cell, options);
  const visible = cell.unavailable ? cell.key : phoneModelName(displayName);

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={cellAriaLabel(rowLabel, columnLabel, cell, displayName)}
      aria-haspopup="dialog"
      data-testid={`model-mapping-cell-${matrix}-${row}-${column}`}
      onClick={onOpen}
      className={cn(
        formControlSurface,
        "flex min-h-11 w-full min-w-0 flex-col items-stretch justify-center gap-0.5 rounded-md px-1 py-1.5 text-left",
      )}
    >
      {inDoubt ? <InDoubtFallback /> : null}
      <span
        className={cn(
          "min-w-0 truncate text-[11px] font-medium leading-tight",
          cell.unavailable ? "[color:hsl(var(--warning))]" : "text-foreground",
        )}
      >
        {visible}
      </span>
      {cell.unavailable ? <NotInCatalog /> : null}
    </button>
  );
}

function MatrixCellSheet({
  title,
  cell,
  options,
  disabled,
  onOpenChange,
  onPick,
}: {
  title: string;
  cell: DiscriminatorCell;
  options: DiscriminatorView["options"];
  disabled: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (value: string) => void;
}) {
  const displayName = modelDisplayName(cell, options);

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
          <SheetDescription>Choose a model from the catalog</SheetDescription>
        </SheetHeader>
        <div className="mt-4 flex flex-col gap-2">
          <Select value={cell.key} disabled={disabled} onValueChange={onPick}>
            <SelectTrigger
              aria-label={title}
              className={cn("h-11", cell.unavailable && "[color:hsl(var(--warning))]")}
            >
              <SelectValue>{cell.unavailable ? cell.key : displayName}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <ModelSelectItems cell={cell} options={options} />
            </SelectContent>
          </Select>
          <p className="break-all font-mono text-xs text-muted-foreground">{cell.key}</p>
          {cell.unavailable ? <NotInCatalog /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ModelSelectItems({
  cell,
  options,
}: {
  cell: DiscriminatorCell;
  options: DiscriminatorView["options"];
}) {
  return (
    <>
      {cell.unavailable ? (
        <SelectItem value={cell.key} disabled>
          {cell.key}
        </SelectItem>
      ) : null}
      {options.map((option) => (
        <SelectItem key={option.key} value={option.key}>
          {option.displayName}
        </SelectItem>
      ))}
    </>
  );
}

function InDoubtFallback() {
  return <span className={cn(SETTINGS_HEADING_CLASS, "leading-tight")}>In-doubt fallback</span>;
}

function NotInCatalog() {
  return (
    <span className="flex min-w-0 items-start gap-1 text-xs leading-tight [color:hsl(var(--warning))]">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">Not in catalog</span>
    </span>
  );
}

function CellLine({
  row,
  className,
  children,
}: {
  row: 1 | 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  const rowClass =
    row === 1 ? "row-start-1" : row === 2 ? "row-start-2" : "row-start-3";
  return (
    <div className={cn("col-start-1 whitespace-nowrap", rowClass, className)}>
      {children}
    </div>
  );
}
