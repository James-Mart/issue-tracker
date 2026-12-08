import type { ModelParameterDefinition, ModelSelection } from "@cursor/sdk";
import {
  MODEL_SLUG_CATALOG_TTL_MS,
  isUsableAgentModelCatalog,
  readAgentModelSlugCatalog,
  type AgentModelCatalogEntry,
} from "../agent-model-slugs.js";
import type { EnsureAgentModelSlugCatalogOptions } from "../agent-model-slugs-sync.js";
import { modelSlugCatalogPath } from "../config.js";
import {
  BUILT_IN_PINS,
  BUILT_IN_PINS_BY_ID,
  COMPOSER_25_PIN_ID,
  RETIRED_BUILT_IN_DECLARATIONS,
  builtInPinSelection,
  findRetiredBuiltIn,
  pinToModelSelection,
  resolveRetiredBuiltIns,
  resolveRetiredPinId,
  retiredBuiltIns,
  validateRetiredBuiltIns,
  type BuiltInPinDefinition,
  type PinParam,
  type RetiredBuiltIn,
  type RetiredBuiltInDeclaration,
} from "./built-in-model-pins.js";
import { IssueError, ModelResolutionError } from "./errors.js";
import { readModelPinStore, type ModelPinStore } from "./model-pin-store.js";
import { formatWritablePinHint } from "./writable-pin-hints.js";

export {
  BUILT_IN_PINS,
  BUILT_IN_PINS_BY_ID,
  COMPOSER_25_PIN_ID,
  RETIRED_BUILT_IN_DECLARATIONS,
  builtInPinSelection,
  findRetiredBuiltIn,
  pinToModelSelection,
  resolveRetiredBuiltIns,
  resolveRetiredPinId,
  retiredBuiltIns,
  validateRetiredBuiltIns,
  type BuiltInPinDefinition,
  type PinParam,
  type RetiredBuiltIn,
  type RetiredBuiltInDeclaration,
};

/** Durable string form of a resolved SDK selection: base id plus its parameters. */
export function formatModelSelection(selection: ModelSelection): string {
  return JSON.stringify(selection);
}

export const MODEL_PIN_CATALOG_TTL_MS = MODEL_SLUG_CATALOG_TTL_MS;

export type PinUnavailableReason =
  | "base-model-gone"
  | "value-gone"
  | "missing-parameter";

export type PinAvailability =
  | { state: "available" }
  | {
      state: "unavailable";
      reason: PinUnavailableReason;
      parameter?: string;
      value?: string;
    };

/** A pin as it reads after built-in overrides apply, before availability. */
export type PinDefinition = {
  id: string;
  nickname?: string;
  builtIn: boolean;
  overridden: boolean;
  baseModel: string;
  params: readonly PinParam[];
};

export type PinView = PinDefinition & { availability: PinAvailability };

export type PinRefusalReason = "unknown-pin" | PinUnavailableReason;

/** Resolution of a model pin was refused; carries the structured reason. */
export class PinResolutionError extends ModelResolutionError {
  readonly pinId: string;
  readonly reason: PinRefusalReason;
  readonly parameter?: string;
  readonly value?: string;

  constructor(
    pinId: string,
    reason: PinRefusalReason,
    message: string,
    detail?: { parameter?: string; value?: string },
  ) {
    super(message);
    this.name = "PinResolutionError";
    this.pinId = pinId;
    this.reason = reason;
    if (detail?.parameter !== undefined) this.parameter = detail.parameter;
    if (detail?.value !== undefined) this.value = detail.value;
  }

  /** Clone this error with caller context prepended to its message. */
  withPrefix(prefix: string): PinResolutionError {
    return new PinResolutionError(
      this.pinId,
      this.reason,
      `${prefix}: ${this.message}`,
      { parameter: this.parameter, value: this.value },
    );
  }
}

/** A resolved live pin id paired with the full SDK selection it sends. */
export type ResolvedPin = {
  pinId: string;
  selection: ModelSelection;
};

export type PinResolutionResult =
  | ({ ok: true } & ResolvedPin)
  | { ok: false; error: PinResolutionError };

export type ReadPinsOptions = {
  catalogPath?: string;
  /** Settings pins and built-in overrides; defaults to `model-pins.json`. */
  storePath?: string;
};

export type CatalogRefreshOptions = Omit<
  EnsureAgentModelSlugCatalogOptions,
  "force"
>;

export type PinServiceOptions = CatalogRefreshOptions &
  Pick<ReadPinsOptions, "storePath">;

export type CatalogRefreshResult = {
  fetchedAt: string | null;
};

export type ModelPinsView = {
  pins: PinView[];
  retired: RetiredBuiltIn[];
  catalogFetchedAt: string | null;
};

/** The catalog as the pin editor reads it: each base model with its advertised parameter values. */
export type PinEditorCatalog = {
  fetchedAt: string | null;
  models: Array<{
    id: string;
    displayName: string;
    parameters: Array<{ id: string; displayName?: string; values: string[] }>;
  }>;
};

export type CatalogModelLike = {
  id: string;
  parameters?: ModelParameterDefinition[];
};

/**
 * Derive a pin's availability against the current catalog models.
 *
 * A pin is unavailable when its base model is absent, any parameter value it
 * sets is no longer advertised, or the base model advertises a parameter the
 * pin does not set.
 */
export function derivePinAvailability(
  pin: Pick<BuiltInPinDefinition, "baseModel" | "params">,
  catalogModels: readonly CatalogModelLike[],
): PinAvailability {
  const model = catalogModels.find(
    (candidate) => candidate.id === pin.baseModel,
  );
  if (!model) {
    return { state: "unavailable", reason: "base-model-gone" };
  }

  const advertised = model.parameters ?? [];
  const advertisedById = new Map(advertised.map((param) => [param.id, param]));

  for (const param of pin.params) {
    const def = advertisedById.get(param.id);
    const allowed =
      def !== undefined &&
      def.values.some((choice) => choice.value === param.value);
    if (!allowed) {
      return {
        state: "unavailable",
        reason: "value-gone",
        parameter: param.id,
        value: param.value,
      };
    }
  }

  const setParamIds = new Set(pin.params.map((param) => param.id));
  for (const def of advertised) {
    if (!setParamIds.has(def.id)) {
      return {
        state: "unavailable",
        reason: "missing-parameter",
        parameter: def.id,
      };
    }
  }

  return { state: "available" };
}

function readUsableDiskCatalog(
  catalogPath: string,
): { models: AgentModelCatalogEntry[]; fetchedAt: string } | null {
  const disk = readAgentModelSlugCatalog(catalogPath);
  return isUsableAgentModelCatalog(disk) ? disk : null;
}

/**
 * The catalog after a refresh — when stale, or always when `options.force` is
 * true — falling back to the last good on-disk copy, or to no models when none
 * exists.
 */
export async function readFreshCatalog(
  options: EnsureAgentModelSlugCatalogOptions = {},
): Promise<{ models: AgentModelCatalogEntry[]; fetchedAt: string | null }> {
  const catalogPath = options.catalogPath ?? modelSlugCatalogPath;
  const { ensureAgentModelSlugCatalog } = await import(
    "../agent-model-slugs-sync.js"
  );
  const synced = await ensureAgentModelSlugCatalog({
    ...options,
    catalogPath,
  });
  if (synced !== null) return synced;
  const disk = readUsableDiskCatalog(catalogPath);
  return disk ?? { models: [], fetchedAt: null };
}

/**
 * Refresh the on-disk SDK catalog when missing or older than the TTL (one hour
 * by default). Keeps the last good on-disk copy when an SDK call fails.
 */
export async function refreshCatalogIfStale(
  options: CatalogRefreshOptions = {},
): Promise<CatalogRefreshResult> {
  const { fetchedAt } = await readFreshCatalog(options);
  return { fetchedAt };
}

/**
 * Re-read the SDK catalog immediately, bypassing the freshness window. Keeps
 * the last good on-disk copy when the SDK call fails.
 */
export async function refreshCatalog(
  options: CatalogRefreshOptions = {},
): Promise<CatalogRefreshResult> {
  const { fetchedAt } = await readFreshCatalog({ ...options, force: true });
  return { fetchedAt };
}

/** Every live pin: built-ins in code order with any stored override applied, then settings pins. */
export function pinDefinitions(store: ModelPinStore): PinDefinition[] {
  const overrides = new Map(
    store.overrides.map((override) => [override.id, override]),
  );
  const builtIns = BUILT_IN_PINS.map((pin): PinDefinition => {
    const override = overrides.get(pin.id);
    if (!override) {
      return {
        id: pin.id,
        builtIn: true,
        overridden: false,
        baseModel: pin.baseModel,
        params: pin.params,
      };
    }
    return {
      id: pin.id,
      ...(override.nickname !== undefined && { nickname: override.nickname }),
      builtIn: true,
      overridden: true,
      baseModel: pin.baseModel,
      params: override.params,
    };
  });
  const settings = store.pins.map(
    (pin): PinDefinition => ({
      id: pin.id,
      ...(pin.nickname !== undefined && { nickname: pin.nickname }),
      builtIn: false,
      overridden: false,
      baseModel: pin.baseModel,
      params: pin.params,
    }),
  );
  return [...builtIns, ...settings];
}

export function findPinDefinition(
  store: ModelPinStore,
  id: string,
): PinDefinition | undefined {
  return pinDefinitions(store).find((pin) => pin.id === id);
}

export function toPinView(
  pin: PinDefinition,
  catalogModels: readonly CatalogModelLike[],
): PinView {
  return { ...pin, availability: derivePinAvailability(pin, catalogModels) };
}

function buildPinViews(
  store: ModelPinStore,
  catalogModels: readonly CatalogModelLike[],
): PinView[] {
  return pinDefinitions(store).map((pin) => toPinView(pin, catalogModels));
}

/** List all pins with availability derived from the on-disk catalog on every read. */
export function listPins(options: ReadPinsOptions = {}): PinView[] {
  const catalogPath = options.catalogPath ?? modelSlugCatalogPath;
  const disk = readUsableDiskCatalog(catalogPath);
  return buildPinViews(readModelPinStore(options.storePath), disk?.models ?? []);
}

/** Refresh the catalog at most once an hour, then return live pins, retired built-ins, and timestamp. */
export async function listPinsView(
  options: PinServiceOptions = {},
): Promise<ModelPinsView> {
  const { storePath, ...catalogOptions } = options;
  const { models, fetchedAt } = await readFreshCatalog(catalogOptions);
  return {
    pins: buildPinViews(readModelPinStore(storePath), models),
    retired: retiredBuiltIns(),
    catalogFetchedAt: fetchedAt,
  };
}

function toPinEditorCatalog(catalog: {
  models: readonly AgentModelCatalogEntry[];
  fetchedAt: string | null;
}): PinEditorCatalog {
  return {
    fetchedAt: catalog.fetchedAt,
    models: catalog.models.map((model) => ({
      id: model.id,
      displayName: model.displayName,
      parameters: (model.parameters ?? []).map((param) => ({
        id: param.id,
        ...(param.displayName !== undefined && {
          displayName: param.displayName,
        }),
        values: param.values.map((choice) => choice.value),
      })),
    })),
  };
}

/** Base models and their advertised parameter values for the pin editor, refreshing the catalog if stale. */
export async function readPinEditorCatalog(
  options: CatalogRefreshOptions = {},
): Promise<PinEditorCatalog> {
  return toPinEditorCatalog(await readFreshCatalog(options));
}

/** Re-read the SDK catalog now and return it as the pin editor reads it. */
export async function refreshPinEditorCatalog(
  options: CatalogRefreshOptions = {},
): Promise<PinEditorCatalog> {
  return toPinEditorCatalog(
    await readFreshCatalog({ ...options, force: true }),
  );
}

/** Compact availability status for CLI output. */
export function formatPinAvailability(availability: PinAvailability): string {
  if (availability.state === "available") return "available";
  switch (availability.reason) {
    case "base-model-gone":
      return "unavailable (base-model-gone)";
    case "value-gone":
      return `unavailable (value-gone: ${availability.parameter}=${availability.value})`;
    case "missing-parameter":
      return `unavailable (missing-parameter: ${availability.parameter})`;
  }
}

/** What a pin lacks against the catalog, e.g. `missing required parameter "fast" for "composer-2.5"`. */
export function describePinGap(
  baseModel: string,
  availability: Extract<PinAvailability, { state: "unavailable" }>,
): string {
  switch (availability.reason) {
    case "base-model-gone":
      return `base model "${baseModel}" is not in the catalog`;
    case "value-gone":
      return `${availability.parameter}=${availability.value} is not advertised by "${baseModel}"`;
    case "missing-parameter":
      return `missing required parameter "${availability.parameter}" for "${baseModel}"`;
  }
}

/** Human-readable refusal message naming the pin and why it is unavailable. */
export function formatPinUnavailableReason(
  pin: Pick<BuiltInPinDefinition, "id" | "baseModel">,
  availability: Extract<PinAvailability, { state: "unavailable" }>,
): string {
  return `model pin "${pin.id}" is unavailable: ${describePinGap(pin.baseModel, availability)}`;
}

/**
 * The pin `id` names, reading a retired built-in through its successor.
 * `resolvedId` is that successor when `id` is retired, and `id` otherwise.
 */
function pinDefinitionForId(
  id: string,
  storePath?: string,
): { resolvedId: string; pin: PinDefinition | undefined } {
  const resolvedId = resolveRetiredPinId(id);
  return {
    resolvedId,
    pin: findPinDefinition(readModelPinStore(storePath), resolvedId),
  };
}

/**
 * The base model id of pin `id`. A retired built-in is read through its
 * successor. A value that is not a pin — a stored legacy catalog id — is
 * `undefined`.
 */
export function pinBaseModel(
  id: string,
  options: Pick<ReadPinsOptions, "storePath"> = {},
): string | undefined {
  return pinDefinitionForId(id, options.storePath).pin?.baseModel;
}

/**
 * Resolve a pin id to its live pin id and full SDK `ModelSelection`.
 * A retired built-in id resolves through its successor chain.
 * Throws {@link PinResolutionError} when the pin is unknown or unavailable.
 */
export function resolveStoredPin(
  id: string,
  options: ReadPinsOptions = {},
): ResolvedPin {
  const { resolvedId: targetId, pin } = pinDefinitionForId(id, options.storePath);
  if (!pin) {
    throw new PinResolutionError(id, "unknown-pin", `"${id}" is not a model pin`);
  }
  const catalogPath = options.catalogPath ?? modelSlugCatalogPath;
  const disk = readUsableDiskCatalog(catalogPath);
  const availability = derivePinAvailability(pin, disk?.models ?? []);
  if (availability.state === "unavailable") {
    const reasonMessage = formatPinUnavailableReason(pin, availability);
    const message =
      targetId !== id
        ? `retired model pin "${id}" -> ${reasonMessage}`
        : reasonMessage;
    throw new PinResolutionError(
      pin.id,
      availability.reason,
      message,
      {
        parameter: availability.parameter,
        value: availability.value,
      },
    );
  }
  return { pinId: pin.id, selection: pinToModelSelection(pin) };
}

/**
 * Resolve a pin id to the SDK `ModelSelection` with its full parameter set.
 * A retired built-in id resolves through its successor chain.
 * Throws {@link PinResolutionError} when the pin is unknown or unavailable.
 */
export function resolvePin(
  id: string,
  options: ReadPinsOptions = {},
): ModelSelection {
  return resolveStoredPin(id, options).selection;
}

/**
 * Resolve a stored pin id to its live pin id, prefixing any
 * {@link PinResolutionError} with caller context.
 */
export function resolveLivePinId(
  id: string,
  prefix: string,
  options: ReadPinsOptions = {},
): string {
  const resolved = tryResolvePin(id, options);
  if (!resolved.ok) throw resolved.error.withPrefix(prefix);
  return resolved.pinId;
}

/**
 * Resolve a pin id to its live id and full SDK selection, returning a
 * structured refusal on {@link PinResolutionError}. Other errors propagate.
 */
export function tryResolvePin(
  id: string,
  options: ReadPinsOptions = {},
): PinResolutionResult {
  try {
    return { ok: true, ...resolveStoredPin(id, options) };
  } catch (err) {
    if (err instanceof PinResolutionError) {
      return { ok: false, error: err };
    }
    throw err;
  }
}

/** Return `value` when it names a live, available model pin, or throw a validation `IssueError`. */
export function assertWritablePin(
  value: string,
  options: ReadPinsOptions = {},
): string {
  const pins = listPins(options);
  const existing = pins.find((pin) => pin.id === value);
  if (existing && existing.availability.state === "available") {
    return existing.id;
  }

  const available = pins.filter((pin) => pin.availability.state === "available");
  const hint = formatWritablePinHint(value, available);

  if (existing && existing.availability.state === "unavailable") {
    throw new IssueError(
      "validation",
      `${formatPinUnavailableReason(existing, existing.availability)}; ${hint}`,
    );
  }

  const retired = findRetiredBuiltIn(value);
  if (retired) {
    throw new IssueError(
      "validation",
      `model pin "${value}" is a retired built-in pin; use its successor "${retired.resolvesTo}"; ${hint}`,
    );
  }

  throw new IssueError("validation", `"${value}" is not a model pin; ${hint}`);
}
