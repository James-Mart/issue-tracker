import { existsSync, readFileSync, writeFileSync } from "fs";
import { modelPinsPath } from "../config.js";
import {
  parseModelPinStore,
  type BuiltInOverrideRecord,
  type ModelPinStore,
  type SettingsPinRecord,
} from "../schemas/model-pins.js";
import {
  BUILT_IN_PINS_BY_ID,
  findRetiredBuiltIn,
} from "./built-in-model-pins.js";

export type { BuiltInOverrideRecord, ModelPinStore, SettingsPinRecord };

/**
 * Read settings pins and built-in overrides. A missing file is an empty store.
 * A file that is not JSON, does not match the schema, reuses a built-in or
 * retired id for a settings pin, repeats an id, or overrides an id that is not
 * a live built-in fails the read, naming the file and the bad entry.
 */
export function readModelPinStore(
  storePath: string = modelPinsPath,
): ModelPinStore {
  if (!existsSync(storePath)) return { pins: [], overrides: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(storePath, "utf8"));
  } catch {
    throw new Error(`model-pins.json at ${storePath} is not valid JSON`);
  }
  const parsed = parseModelPinStore(raw);
  if (!parsed.ok) {
    throw new Error(`model-pins.json at ${storePath}: ${parsed.message}`);
  }
  const problem = storeIdProblem(parsed.store);
  if (problem !== null) {
    throw new Error(`model-pins.json at ${storePath}: ${problem}`);
  }
  return parsed.store;
}

export function writeModelPinStore(
  store: ModelPinStore,
  storePath: string = modelPinsPath,
): void {
  writeFileSync(storePath, `${JSON.stringify(store, null, 2)}\n`);
}

/**
 * Why `id` cannot name a settings pin beside `settingsIds`: it is a live
 * built-in, a retired built-in, or already a settings pin. `null` when free.
 */
export function settingsPinIdConflict(
  id: string,
  settingsIds: ReadonlySet<string>,
): string | null {
  if (BUILT_IN_PINS_BY_ID.has(id)) {
    return `model pin id "${id}" is a built-in pin`;
  }
  const retired = findRetiredBuiltIn(id);
  if (retired) {
    return `model pin id "${id}" is a retired built-in id (successor: "${retired.resolvesTo}")`;
  }
  if (settingsIds.has(id)) {
    return `model pin "${id}" already exists`;
  }
  return null;
}

function storeIdProblem(store: ModelPinStore): string | null {
  const settingsIds = new Set<string>();
  for (const pin of store.pins) {
    const conflict = settingsPinIdConflict(pin.id, settingsIds);
    if (conflict !== null) return conflict;
    settingsIds.add(pin.id);
  }
  const overrideIds = new Set<string>();
  for (const override of store.overrides) {
    if (!BUILT_IN_PINS_BY_ID.has(override.id)) {
      return `override "${override.id}" names no live built-in pin`;
    }
    if (overrideIds.has(override.id)) {
      return `duplicate override "${override.id}"`;
    }
    overrideIds.add(override.id);
  }
  return null;
}
