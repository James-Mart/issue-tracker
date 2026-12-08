import { existsSync, readFileSync, writeFileSync } from "fs";
import { listedAgentModels } from "./agent-model-slugs.js";
import { discriminatorPath } from "./config.js";
import {
  isModelPin,
  modelPinKeys,
  parseModelKey,
  toModelSelection,
  type ModelKey,
} from "./services/model-selection.js";
import { IssueError } from "./services/errors.js";
import { assertStoreWritable } from "./services/store-read-only.js";
import {
  implementLevels,
  parseDiscriminator,
  planLevels,
  type DiscriminatorMatrices,
  type ImplementLevel,
  type PlanLevel,
} from "./schemas/discriminator.js";

export type ReadDiscriminatorOptions = {
  filePath?: string;
};

export type DiscriminatorCell = {
  key: string;
  unavailable: boolean;
};

export type DiscriminatorOption = {
  key: string;
  displayName: string;
};

export type DiscriminatorView = {
  implement: Record<ImplementLevel, Record<ImplementLevel, DiscriminatorCell>>;
  plan: Record<PlanLevel, Record<PlanLevel, DiscriminatorCell>>;
  options: DiscriminatorOption[];
};

/** The matrices a missing file reads as. */
function defaultDiscriminatorMatrices(): DiscriminatorMatrices {
  return {
    implement: {
      low: { low: "composer-2.5", mid: "composer-2.5", high: "cursor-grok-4.7" },
      mid: {
        low: "cursor-grok-4.7",
        mid: "cursor-grok-4.7",
        high: "claude-opus-5-5-thinking-high",
      },
      high: {
        low: "claude-opus-5-5-thinking-high",
        mid: "claude-opus-5-5-thinking-high",
        high: "claude-opus-5-5-thinking-high",
      },
    },
    plan: {
      low: { low: "cursor-grok-4.7", high: "claude-opus-5-5-thinking-high" },
      high: {
        low: "claude-opus-5-5-thinking-high",
        high: "claude-opus-5-5-thinking-high",
      },
    },
  };
}

/**
 * A model key is available when it is an app pin name or an id in the current
 * agent-model catalog.
 */
export function isAvailableModelKey(key: string): key is ModelKey {
  return keyIsAvailable(key, catalogIds(listedAgentModels()));
}

/** A missing file is the in-code defaults; a malformed file throws. */
export function readDiscriminator(
  options: ReadDiscriminatorOptions = {},
): DiscriminatorMatrices {
  const filePath = options.filePath ?? discriminatorPath;
  if (!existsSync(filePath)) return defaultDiscriminatorMatrices();
  return parseDiscriminatorFile(readFileSync(filePath, "utf8"), filePath);
}

export type DiscriminatorCellWrite = {
  matrix: string;
  row: string;
  column: string;
  value: string;
  filePath?: string;
};

export type DiscriminatorMatrixReset = Pick<
  DiscriminatorCellWrite,
  "matrix" | "filePath"
>;

type CellLocation =
  | { matrix: "implement"; row: ImplementLevel; column: ImplementLevel }
  | { matrix: "plan"; row: PlanLevel; column: PlanLevel };

/**
 * Persist one cell and return the view. A missing file is created from the
 * in-code defaults with that cell set. Refuses an unknown matrix, row, or
 * column, and an unavailable value (the error names the value).
 */
export function writeDiscriminatorCell(
  input: DiscriminatorCellWrite,
): DiscriminatorView {
  assertStoreWritable();
  const location = parseCellLocation(input.matrix, input.row, input.column);
  if (!isAvailableModelKey(input.value)) {
    throw new IssueError("validation", `unavailable value "${input.value}"`);
  }
  const filePath = input.filePath ?? discriminatorPath;
  const matrices = withCell(readDiscriminator({ filePath }), location, input.value);
  return persistDiscriminatorMatrices(filePath, matrices);
}

/**
 * Replace one matrix with in-code defaults and leave the other as stored. A
 * missing file is created with the defaulted matrix and defaults for the other.
 */
export function resetDiscriminatorMatrix(
  input: DiscriminatorMatrixReset,
): DiscriminatorView {
  assertStoreWritable();
  const matrix = parseMatrixKind(input.matrix);
  const filePath = input.filePath ?? discriminatorPath;
  const defaults = defaultDiscriminatorMatrices();
  const stored = readDiscriminator({ filePath });
  return persistDiscriminatorMatrices(filePath, {
    ...stored,
    [matrix]: defaults[matrix],
  });
}

/** Every stored cell value across both matrices. */
export function discriminatorCellValues(matrices: DiscriminatorMatrices): string[] {
  return [matrices.implement, matrices.plan].flatMap((matrix) =>
    Object.values(matrix).flatMap((row) => Object.values(row)),
  );
}

/**
 * Point every cell whose value is a key of `rewrites` at its target, writing
 * the file only when a cell changes. Targets are not checked for availability;
 * the caller vouches for them. Returns the number of cells rewritten.
 */
export function rewriteDiscriminatorCells(
  rewrites: ReadonlyMap<string, string>,
  options: ReadDiscriminatorOptions = {},
): number {
  assertStoreWritable();
  const filePath = options.filePath ?? discriminatorPath;
  const stored = readDiscriminator({ filePath });
  let rewritten = 0;
  const rewriteCell = (key: string): string => {
    const target = rewrites.get(key);
    if (target === undefined) return key;
    rewritten += 1;
    return target;
  };
  const matrices: DiscriminatorMatrices = {
    implement: mapCells(stored.implement, rewriteCell),
    plan: mapCells(stored.plan, rewriteCell),
  };
  if (rewritten > 0) writeDiscriminatorFile(filePath, matrices);
  return rewritten;
}

/** Matrices with each cell flagged, plus the options a cell can take. */
export function readDiscriminatorView(
  options: ReadDiscriminatorOptions = {},
): DiscriminatorView {
  const matrices = readDiscriminator(options);
  const models = listedAgentModels();
  const ids = catalogIds(models);
  return {
    implement: flagMatrix(matrices.implement, implementLevels, implementLevels, ids),
    plan: flagMatrix(matrices.plan, planLevels, planLevels, ids),
    options: modelKeyOptions(models),
  };
}

function parseDiscriminatorFile(raw: string, filePath: string): DiscriminatorMatrices {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`discriminator.json at ${filePath} is not valid JSON`);
  }
  const result = parseDiscriminator(parsed);
  if (!result.ok) {
    throw new Error(`discriminator.json at ${filePath}: ${result.message}`);
  }
  return result.matrices;
}

function parseMatrixKind(matrix: string): "implement" | "plan" {
  if (matrix === "implement" || matrix === "plan") return matrix;
  throw new IssueError("validation", `unknown matrix "${matrix}"`);
}

function parseCellLocation(matrix: string, row: string, column: string): CellLocation {
  const kind = parseMatrixKind(matrix);
  const levels: readonly string[] = kind === "implement" ? implementLevels : planLevels;
  if (!levels.includes(row)) {
    throw new IssueError("validation", `unknown row "${row}"`);
  }
  if (!levels.includes(column)) {
    throw new IssueError("validation", `unknown column "${column}"`);
  }
  return { matrix, row, column } as CellLocation;
}

function writeDiscriminatorFile(
  filePath: string,
  matrices: DiscriminatorMatrices,
): void {
  writeFileSync(filePath, `${JSON.stringify(matrices, null, 2)}\n`);
}

function persistDiscriminatorMatrices(
  filePath: string,
  matrices: DiscriminatorMatrices,
): DiscriminatorView {
  writeDiscriminatorFile(filePath, matrices);
  return readDiscriminatorView({ filePath });
}

function mapCells<M extends Record<string, Record<string, string>>>(
  matrix: M,
  fn: (key: string) => string,
): M {
  return Object.fromEntries(
    Object.entries(matrix).map(([row, cells]) => [
      row,
      Object.fromEntries(
        Object.entries(cells).map(([column, key]) => [column, fn(key)]),
      ),
    ]),
  ) as M;
}

function withCell(
  matrices: DiscriminatorMatrices,
  location: CellLocation,
  value: string,
): DiscriminatorMatrices {
  if (location.matrix === "implement") {
    const { row, column } = location;
    return {
      ...matrices,
      implement: {
        ...matrices.implement,
        [row]: { ...matrices.implement[row], [column]: value },
      },
    };
  }
  const { row, column } = location;
  return {
    ...matrices,
    plan: {
      ...matrices.plan,
      [row]: { ...matrices.plan[row], [column]: value },
    },
  };
}

function catalogIds(models: readonly { id: string }[]): Set<string> {
  return new Set(models.map((model) => model.id));
}

function keyIsAvailable(key: string, ids: ReadonlySet<string>): boolean {
  return isModelPin(key) || ids.has(key);
}

function flagMatrix<R extends string, C extends string>(
  matrix: Record<R, Record<C, string>>,
  rows: readonly R[],
  columns: readonly C[],
  ids: ReadonlySet<string>,
): Record<R, Record<C, DiscriminatorCell>> {
  const flagged = {} as Record<R, Record<C, DiscriminatorCell>>;
  for (const row of rows) {
    const cells = {} as Record<C, DiscriminatorCell>;
    for (const column of columns) {
      const key = matrix[row][column];
      cells[column] = { key, unavailable: !keyIsAvailable(key, ids) };
    }
    flagged[row] = cells;
  }
  return flagged;
}

function modelKeyOptions(
  models: readonly { id: string; displayName: string }[],
): DiscriminatorOption[] {
  const displayNameById = new Map(models.map((model) => [model.id, model.displayName]));
  const sentByPin = new Set<string>();
  const pins = modelPinKeys().map((pin) => {
    const baseId = toModelSelection(parseModelKey(pin)).id;
    sentByPin.add(baseId);
    // The catalog is the source of a pin's display name. When it does not
    // list the base model, the pin name is the label so the option still appears.
    const displayName = displayNameById.get(baseId) ?? pin;
    return { key: pin, displayName };
  });
  const catalogOnly = models
    .filter((model) => !sentByPin.has(model.id))
    .map((model) => ({ key: model.id, displayName: model.displayName }));
  return [...pins, ...catalogOnly];
}
