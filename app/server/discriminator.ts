import { existsSync, readFileSync } from "fs";
import { listedAgentModels } from "./agent-model-slugs.js";
import { discriminatorPath } from "./config.js";
import {
  isModelPin,
  modelPinKeys,
  parseModelKey,
  toModelSelection,
} from "./services/model-selection.js";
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
export function isAvailableModelKey(key: string): boolean {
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
