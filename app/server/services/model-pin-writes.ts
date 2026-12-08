import type {
  CreateModelPinBody,
  DeleteModelPinBody,
  EditModelPinBody,
} from "../schemas/model-pins.js";
import {
  BUILT_IN_PINS_BY_ID,
  findRetiredBuiltIn,
  type BuiltInPinDefinition,
  type PinParam,
  type RetiredBuiltIn,
} from "./built-in-model-pins.js";
import { IssueError } from "./errors.js";
import {
  readModelPinStore,
  settingsPinIdConflict,
  writeModelPinStore,
  type ModelPinStore,
  type SettingsPinRecord,
} from "./model-pin-store.js";
import {
  derivePinAvailability,
  describePinGap,
  findPinDefinition,
  formatPinUnavailableReason,
  readFreshCatalog,
  toPinView,
  type CatalogModelLike,
  type PinServiceOptions,
  type PinView,
} from "./model-pins.js";
import {
  countModelReferences,
  formatReferenceCounts,
  rewriteModelReferences,
  totalReferences,
  type ReferenceCounts,
} from "./model-references.js";
import { assertStoreWritable } from "./store-read-only.js";

/** What a settings pin delete did: the replacement, if any, and what it rewrote. */
export type PinDeletion = {
  id: string;
  replacement?: string;
  rewritten: ReferenceCounts;
};

type PinWrite = {
  store: ModelPinStore;
  models: readonly CatalogModelLike[];
};

type PinIdKind =
  | { kind: "built-in"; pin: BuiltInPinDefinition }
  | { kind: "settings"; pin: SettingsPinRecord }
  | { kind: "retired"; retired: RetiredBuiltIn }
  | { kind: "unknown" };

/**
 * Create a settings pin. Refuses an id already used by a pin or a retired
 * built-in, and a parameter set that is not complete against the catalog.
 */
export async function createSettingsPin(
  input: CreateModelPinBody,
  options: PinServiceOptions = {},
): Promise<PinView> {
  const { store, models } = await openPinWrite(options);
  const conflict = settingsPinIdConflict(
    input.id,
    new Set(store.pins.map((pin) => pin.id)),
  );
  if (conflict !== null) throw new IssueError("conflict", conflict);
  const pin: SettingsPinRecord = {
    id: input.id,
    ...(input.nickname !== undefined && { nickname: input.nickname }),
    baseModel: input.baseModel,
    params: input.params,
  };
  assertCompleteOnWrite(pin.id, pin, models);
  return persist({ ...store, pins: [...store.pins, pin] }, pin.id, models, options);
}

/**
 * Edit a settings pin, or write a built-in's override (nickname and parameter
 * values only). The saved pin must be complete against the catalog; moving a
 * settings pin to another base model requires that model's parameters in the
 * same edit.
 */
export async function editPin(
  id: string,
  patch: EditModelPinBody,
  options: PinServiceOptions = {},
): Promise<PinView> {
  const { store, models } = await openPinWrite(options);
  const target = classifyPinId(id, store);
  switch (target.kind) {
    case "built-in":
      return persist(
        withBuiltInOverride(store, target.pin, patch, models),
        id,
        models,
        options,
      );
    case "settings":
      return persist(
        withSettingsPinEdit(store, target.pin, patch, models),
        id,
        models,
        options,
      );
    case "retired":
      throw new IssueError(
        "validation",
        `retired built-in pin "${id}" cannot be edited; it resolves to "${target.retired.resolvesTo}"`,
      );
    case "unknown":
      throw new IssueError("not_found", `unknown model pin "${id}"`);
  }
}

/** Drop a built-in's stored override so it reads as defined in code again. */
export async function resetBuiltInOverride(
  id: string,
  options: PinServiceOptions = {},
): Promise<PinView> {
  const { store, models } = await openPinWrite(options);
  const target = classifyPinId(id, store);
  switch (target.kind) {
    case "built-in":
      break;
    case "settings":
      throw new IssueError(
        "validation",
        `model pin "${id}" is a settings pin; only a built-in pin has an override`,
      );
    case "retired":
      throw new IssueError(
        "validation",
        `retired built-in pin "${id}" has no override; it resolves to "${target.retired.resolvesTo}"`,
      );
    case "unknown":
      throw new IssueError("not_found", `unknown model pin "${id}"`);
  }
  if (!store.overrides.some((override) => override.id === id)) {
    throw new IssueError("not_found", `built-in pin "${id}" has no override`);
  }
  return persist(
    {
      ...store,
      overrides: store.overrides.filter((override) => override.id !== id),
    },
    id,
    models,
    options,
  );
}

/** Stored model values naming a live or retired pin id, per reference kind. */
export function readPinReferences(
  id: string,
  options: Pick<PinServiceOptions, "storePath"> = {},
): ReferenceCounts {
  if (classifyPinId(id, readModelPinStore(options.storePath)).kind === "unknown") {
    throw new IssueError("not_found", `unknown model pin "${id}"`);
  }
  return countModelReferences(id);
}

/**
 * Delete a settings pin. When stored values reference it, an available
 * replacement pin is required and every reference is rewritten to it before
 * the pin is removed. Built-in and retired built-in pins cannot be deleted.
 */
export async function deleteSettingsPin(
  id: string,
  input: DeleteModelPinBody,
  options: PinServiceOptions = {},
): Promise<PinDeletion> {
  const { store, models } = await openPinWrite(options);
  const target = classifyPinId(id, store);
  switch (target.kind) {
    case "settings":
      break;
    case "built-in":
      throw new IssueError(
        "validation",
        `built-in pin "${id}" cannot be deleted; a release retires it in code`,
      );
    case "retired":
      throw new IssueError(
        "validation",
        `retired built-in pin "${id}" cannot be deleted; it resolves to "${target.retired.resolvesTo}"`,
      );
    case "unknown":
      throw new IssueError("not_found", `unknown model pin "${id}"`);
  }
  const { replacement } = input;
  let rewritten: ReferenceCounts;
  if (replacement === undefined) {
    rewritten = countModelReferences(id);
    if (totalReferences(rewritten) > 0) {
      throw new IssueError(
        "conflict",
        `model pin "${id}" is referenced (${formatReferenceCounts(rewritten)}); deleting it requires a replacement pin`,
        { references: rewritten },
      );
    }
  } else {
    assertReplacementPin(id, replacement, store, models);
    rewritten = await rewriteModelReferences(new Map([[id, replacement]]));
  }
  // Re-read after the rewrite's awaits so a pin write that landed meanwhile is kept.
  const current = readModelPinStore(options.storePath);
  writeModelPinStore(
    { ...current, pins: current.pins.filter((pin) => pin.id !== id) },
    options.storePath,
  );
  return { id, ...(replacement !== undefined && { replacement }), rewritten };
}

/**
 * Refuse a read-only store, then read the catalog (refreshing if stale) and
 * the pin store. The store is read after the catalog await so the write that
 * follows is one synchronous read-modify-write.
 */
async function openPinWrite(options: PinServiceOptions): Promise<PinWrite> {
  assertStoreWritable();
  const { storePath, ...catalogOptions } = options;
  const { models } = await readFreshCatalog(catalogOptions);
  return { store: readModelPinStore(storePath), models };
}

function classifyPinId(id: string, store: ModelPinStore): PinIdKind {
  const builtIn = BUILT_IN_PINS_BY_ID.get(id);
  if (builtIn) return { kind: "built-in", pin: builtIn };
  const retired = findRetiredBuiltIn(id);
  if (retired) return { kind: "retired", retired };
  const settings = store.pins.find((pin) => pin.id === id);
  if (settings) return { kind: "settings", pin: settings };
  return { kind: "unknown" };
}

function withBuiltInOverride(
  store: ModelPinStore,
  builtIn: BuiltInPinDefinition,
  patch: EditModelPinBody,
  models: readonly CatalogModelLike[],
): ModelPinStore {
  if (patch.baseModel !== undefined) {
    throw new IssueError(
      "validation",
      `built-in pin "${builtIn.id}" keeps the base model defined in code ("${builtIn.baseModel}")`,
    );
  }
  const current = store.overrides.find((override) => override.id === builtIn.id);
  const nickname = nextNickname(current?.nickname, patch.nickname);
  const params = patch.params ?? current?.params ?? [...builtIn.params];
  assertCompleteOnWrite(
    builtIn.id,
    { baseModel: builtIn.baseModel, params },
    models,
  );
  const override = {
    id: builtIn.id,
    ...(nickname !== undefined && { nickname }),
    params,
  };
  return {
    ...store,
    overrides: current
      ? store.overrides.map((entry) =>
          entry.id === builtIn.id ? override : entry,
        )
      : [...store.overrides, override],
  };
}

function withSettingsPinEdit(
  store: ModelPinStore,
  current: SettingsPinRecord,
  patch: EditModelPinBody,
  models: readonly CatalogModelLike[],
): ModelPinStore {
  const baseModel = patch.baseModel ?? current.baseModel;
  if (baseModel !== current.baseModel && patch.params === undefined) {
    throw new IssueError(
      "validation",
      `moving model pin "${current.id}" to "${baseModel}" requires that model's full parameter set in the same edit`,
    );
  }
  const nickname = nextNickname(current.nickname, patch.nickname);
  const edited: SettingsPinRecord = {
    id: current.id,
    ...(nickname !== undefined && { nickname }),
    baseModel,
    params: patch.params ?? current.params,
  };
  assertCompleteOnWrite(current.id, edited, models);
  return {
    ...store,
    pins: store.pins.map((pin) => (pin.id === current.id ? edited : pin)),
  };
}

function assertReplacementPin(
  id: string,
  replacement: string,
  store: ModelPinStore,
  models: readonly CatalogModelLike[],
): void {
  if (replacement === id) {
    throw new IssueError(
      "validation",
      `replacement "${replacement}" is the pin being deleted`,
    );
  }
  const retired = findRetiredBuiltIn(replacement);
  if (retired) {
    throw new IssueError(
      "validation",
      `replacement "${replacement}" is a retired built-in pin; use its successor "${retired.resolvesTo}"`,
    );
  }
  const pin = findPinDefinition(store, replacement);
  if (!pin) {
    throw new IssueError(
      "validation",
      `replacement "${replacement}" is not a model pin`,
    );
  }
  const availability = derivePinAvailability(pin, models);
  if (availability.state === "unavailable") {
    throw new IssueError(
      "validation",
      `replacement ${formatPinUnavailableReason(pin, availability)}`,
    );
  }
}

/** `undefined` keeps the current nickname; `null` clears it. */
function nextNickname(
  current: string | undefined,
  patch: string | null | undefined,
): string | undefined {
  if (patch === undefined) return current;
  return patch ?? undefined;
}

function assertCompleteOnWrite(
  id: string,
  pin: { baseModel: string; params: readonly PinParam[] },
  models: readonly CatalogModelLike[],
): void {
  const seen = new Set<string>();
  for (const param of pin.params) {
    if (seen.has(param.id)) {
      throw new IssueError(
        "validation",
        `cannot save model pin "${id}": parameter "${param.id}" is set more than once`,
      );
    }
    seen.add(param.id);
  }
  const availability = derivePinAvailability(pin, models);
  if (availability.state === "unavailable") {
    throw new IssueError(
      "validation",
      `cannot save model pin "${id}": ${describePinGap(pin.baseModel, availability)}`,
    );
  }
}

function persist(
  store: ModelPinStore,
  id: string,
  models: readonly CatalogModelLike[],
  options: PinServiceOptions,
): PinView {
  writeModelPinStore(store, options.storePath);
  const pin = findPinDefinition(store, id);
  if (!pin) throw new Error(`model pin "${id}" missing after write`);
  return toPinView(pin, models);
}
