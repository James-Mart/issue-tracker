import type { ModelSelection } from "@cursor/sdk";

export interface PinParam {
  id: string;
  value: string;
}

export interface BuiltInPinDefinition {
  id: string;
  baseModel: string;
  params: readonly PinParam[];
}

export interface RetiredBuiltInDeclaration {
  id: string;
  successor: string;
}

export interface RetiredBuiltIn {
  id: string;
  resolvesTo: string;
}

/** Build the SDK `ModelSelection` for a pin's base model and full parameter set. */
export function pinToModelSelection(
  pin: Pick<BuiltInPinDefinition, "baseModel" | "params">,
): ModelSelection {
  return pin.params.length > 0
    ? { id: pin.baseModel, params: [...pin.params] }
    : { id: pin.baseModel };
}

/** Default built-in pin for new conversations, the work-loop coordinator, and transcript cleanup. */
export const COMPOSER_25_PIN_ID = "composer-2.5";

/**
 * Live built-in model pins defined in code. Each names one SDK catalog base
 * model and sets one advertised value for every parameter that base model
 * advertises.
 *
 * Everything beyond the base id travels in `params` as `{ id, value }` string
 * pairs because the SDK builds its request from `id` and `params` alone — any
 * top-level parameter key or unrecognized pair is ignored silently.
 */
export const BUILT_IN_PINS: readonly BuiltInPinDefinition[] = [
  {
    id: COMPOSER_25_PIN_ID,
    baseModel: "composer-2.5",
    params: [{ id: "fast", value: "true" }],
  },
  {
    id: "cursor-grok-4.7",
    baseModel: "grok-4.7",
    params: [
      { id: "reasoning_effort", value: "high" },
      { id: "fast", value: "false" },
      // The catalog also advertises 500k and marks it default, but the
      // registry rejects that value. 256k is the context that runs.
      { id: "context", value: "256k" },
    ],
  },
  {
    id: "claude-opus-5-5-thinking-high",
    baseModel: "claude-opus-5-5",
    params: [
      { id: "effort", value: "high" },
      { id: "context", value: "300k" },
      { id: "fast", value: "false" },
    ],
  },
  {
    id: "claude-fable-5-2-thinking-high-fast",
    baseModel: "claude-fable-5-2",
    params: [
      { id: "effort", value: "high" },
      { id: "context", value: "300k" },
      { id: "fast", value: "true" },
    ],
  },
  {
    id: "gemini-4-neon-high",
    baseModel: "gemini-4-neon",
    params: [
      { id: "reasoning_effort", value: "high" },
      { id: "context", value: "300k" },
    ],
  },
];

/**
 * Built-in pins retired by a release, each paired with its declared successor.
 * Chains resolve to a live built-in in {@link BUILT_IN_PINS}.
 */
export const RETIRED_BUILT_IN_DECLARATIONS: readonly RetiredBuiltInDeclaration[] =
  [{ id: "cursor-grok-4.5", successor: "cursor-grok-4.7" }];

export const BUILT_IN_PINS_BY_ID: ReadonlyMap<string, BuiltInPinDefinition> =
  new Map(BUILT_IN_PINS.map((pin) => [pin.id, pin]));

/** SDK `ModelSelection` for a live built-in pin id defined in code. */
export function builtInPinSelection(id: string): ModelSelection {
  const pin = BUILT_IN_PINS_BY_ID.get(id);
  if (!pin) {
    throw new Error(`"${id}" is not a live built-in model pin`);
  }
  return pinToModelSelection(pin);
}

/**
 * Validate retired built-in declarations and resolve every chain to the live
 * built-in pin it ends at. Throws when a declaration loops, ends at a retired
 * id with no successor, duplicates an id, collides with a live built-in, or
 * names an id that is not a built-in.
 */
export function resolveRetiredBuiltIns(
  declarations: readonly RetiredBuiltInDeclaration[] = RETIRED_BUILT_IN_DECLARATIONS,
  liveBuiltIns: readonly Pick<BuiltInPinDefinition, "id">[] = BUILT_IN_PINS,
): RetiredBuiltIn[] {
  const liveIds = new Set(liveBuiltIns.map((pin) => pin.id));
  const declaredById = new Map<string, RetiredBuiltInDeclaration>();

  for (const decl of declarations) {
    if (decl.id.trim().length === 0) {
      throw new Error("retired built-in declaration has an empty id");
    }
    if (liveIds.has(decl.id)) {
      throw new Error(
        `retired built-in "${decl.id}" is also a live built-in pin`,
      );
    }
    if (declaredById.has(decl.id)) {
      throw new Error(`duplicate retired built-in declaration "${decl.id}"`);
    }
    declaredById.set(decl.id, decl);
  }

  return declarations.map((decl) => {
    let entry = decl;
    const chain = [decl.id];
    const visited = new Set([decl.id]);

    for (;;) {
      const next = entry.successor;
      if (next.trim().length === 0) {
        throw new Error(`retired built-in "${entry.id}" has no successor`);
      }
      if (liveIds.has(next)) {
        return { id: decl.id, resolvesTo: next };
      }
      if (visited.has(next)) {
        throw new Error(
          `retired built-in declaration loops: ${[...chain, next].join(" -> ")}`,
        );
      }
      const nextEntry = declaredById.get(next);
      if (nextEntry) {
        visited.add(next);
        chain.push(next);
        entry = nextEntry;
        continue;
      }
      throw new Error(
        `retired built-in "${entry.id}" names successor "${next}", which is not a built-in pin`,
      );
    }
  });
}

type ResolvedRetiredCache = {
  list: readonly RetiredBuiltIn[];
  byId: ReadonlyMap<string, RetiredBuiltIn>;
};

let defaultRetiredCache: ResolvedRetiredCache | null = null;

function getDefaultRetiredBuiltIns(): ResolvedRetiredCache {
  if (defaultRetiredCache === null) {
    const list = resolveRetiredBuiltIns(
      RETIRED_BUILT_IN_DECLARATIONS,
      BUILT_IN_PINS,
    );
    defaultRetiredCache = {
      list,
      byId: new Map(list.map((entry) => [entry.id, entry])),
    };
  }
  return defaultRetiredCache;
}

/** Retired built-in pin ids, each paired with the live pin its chain ends at. */
export function retiredBuiltIns(): RetiredBuiltIn[] {
  return [...getDefaultRetiredBuiltIns().list];
}

/** Look up a retired built-in pin id and the live pin its chain ends at. */
export function findRetiredBuiltIn(id: string): RetiredBuiltIn | undefined {
  return getDefaultRetiredBuiltIns().byId.get(id);
}

/** The live built-in pin id a retired id resolves to, or `id` unchanged. */
export function resolveRetiredPinId(id: string): string {
  return findRetiredBuiltIn(id)?.resolvesTo ?? id;
}

export function retiredPinSuccessorMarker(resolvesTo: string): string {
  return `-> ${resolvesTo}`;
}

/**
 * Label for a stored model value. The id is the label. A retired built-in
 * also shows the pin its chain ends at. A legacy catalog id is returned as stored.
 */
export function labelStoredModelId(id: string): string {
  const resolved = resolveRetiredPinId(id);
  return resolved === id ? id : `${id} ${retiredPinSuccessorMarker(resolved)}`;
}

export function validateRetiredBuiltIns(
  declarations?: readonly RetiredBuiltInDeclaration[],
  liveBuiltIns?: readonly Pick<BuiltInPinDefinition, "id">[],
): void {
  if (declarations === undefined && liveBuiltIns === undefined) {
    getDefaultRetiredBuiltIns();
    return;
  }
  resolveRetiredBuiltIns(declarations, liveBuiltIns);
}
