import { AlertTriangle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ShellInlineFault, ShellLoadingState } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import {
  SETTINGS_HEADING_CLASS,
  SettingsCard,
} from "@/features/issues/components/detail-section";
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

function labeledAxes<T extends string>(
  ids: readonly T[],
  labelFor: Record<T, string>,
): { id: T; label: string }[] {
  return ids.map((id) => ({ id, label: labelFor[id] }));
}

const IMPLEMENT_ROWS = labeledAxes(implementLevels, {
  low: "Judgment low",
  mid: "Judgment mid",
  high: "Judgment high",
} satisfies Record<ImplementLevel, string>);

const IMPLEMENT_COLUMNS = labeledAxes(implementLevels, {
  low: "Verification low",
  mid: "Verification mid",
  high: "Verification high",
} satisfies Record<ImplementLevel, string>);

const PLAN_ROWS = labeledAxes(planLevels, {
  low: "Novelty low",
  high: "Novelty high",
} satisfies Record<PlanLevel, string>);

const PLAN_COLUMNS = labeledAxes(planLevels, {
  low: "Blast radius low",
  high: "Blast radius high",
} satisfies Record<PlanLevel, string>);

function isPlanInDoubtCell(matrix: string, row: string, column: string): boolean {
  return matrix === "plan" && row === "high" && column === "high";
}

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

  const pending = setCell.isPending ? setCell.variables : undefined;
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
  matrix: "implement" | "plan";
  rows: { id: R; label: string }[];
  columns: { id: C; label: string }[];
  cellAt: (row: R, column: C) => DiscriminatorCell;
  options: DiscriminatorView["options"];
  pending: { matrix: string; row: string; column: string } | undefined;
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

function MatrixGrid<R extends string, C extends string>({
  matrix,
  rows,
  columns,
  cellAt,
  options,
  pending,
  resetLocked,
  onPick,
}: {
  matrix: "implement" | "plan";
  rows: { id: R; label: string }[];
  columns: { id: C; label: string }[];
  cellAt: (row: R, column: C) => DiscriminatorCell;
  options: DiscriminatorView["options"];
  pending: { matrix: string; row: string; column: string } | undefined;
  resetLocked: boolean;
  onPick: (row: R, column: C, value: string) => void;
}) {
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
          <p
            key={column.id}
            className={cn(SETTINGS_HEADING_CLASS, "px-3 text-center")}
          >
            {column.label}
          </p>
        ))}
        {rows.map((row) => (
          <div className="contents" key={row.id}>
            <p className={cn(SETTINGS_HEADING_CLASS, "pr-3 text-right")}>
              {row.label}
            </p>
            {columns.map((column) => (
              <MatrixCell
                key={column.id}
                matrix={matrix}
                row={row.id}
                column={column.id}
                rowLabel={row.label}
                columnLabel={column.label}
                cell={cellAt(row.id, column.id)}
                options={options}
                inDoubt={isPlanInDoubtCell(matrix, row.id, column.id)}
                disabled={
                  resetLocked ||
                  (pending?.matrix === matrix &&
                    pending.row === row.id &&
                    pending.column === column.id)
                }
                onValueChange={(value) => onPick(row.id, column.id, value)}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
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
}: {
  matrix: string;
  row: string;
  column: string;
  rowLabel: string;
  columnLabel: string;
  cell: DiscriminatorCell;
  options: DiscriminatorView["options"];
  inDoubt: boolean;
  disabled: boolean;
  onValueChange: (value: string) => void;
}) {
  const displayName =
    options.find((option) => option.key === cell.key)?.displayName ?? cell.key;
  const primaryRow = inDoubt ? 2 : 1;
  const secondaryRow = inDoubt ? 3 : 2;
  const label = cell.unavailable
    ? `${rowLabel}, ${columnLabel}, ${cell.key}, not in catalog`
    : `${rowLabel}, ${columnLabel}, ${displayName}`;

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
          <CellLine row={1} className={SETTINGS_HEADING_CLASS}>
            In-doubt fallback
          </CellLine>
        ) : null}
        {cell.unavailable ? (
          <>
            <CellLine row={primaryRow} className="font-medium [color:hsl(var(--warning))]">
              {cell.key}
            </CellLine>
            <CellLine
              row={secondaryRow}
              className="flex items-center gap-1 text-xs [color:hsl(var(--warning))]"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              Not in catalog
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
      </SelectContent>
    </Select>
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
