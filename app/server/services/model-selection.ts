import type { ModelSelection } from "@cursor/sdk";
import { assertAllowedAgentModelSlug } from "../agent-model-slugs.js";
import { BUILT_IN_PINS, pinToModelSelection } from "./built-in-model-pins.js";

declare const modelKeyBrand: unique symbol;

/**
 * A model name the app has checked: a pin in {@link MODEL_PINS} or an id the
 * model catalog lists. {@link toModelSelection} translates it to the
 * selection the SDK boundary takes.
 */
export type ModelKey = string & { readonly [modelKeyBrand]: true };

const MODEL_PINS: Record<string, ModelSelection> = Object.fromEntries(
  BUILT_IN_PINS.map((pin) => [pin.id, pinToModelSelection(pin)]),
);

export function isModelPin(value: string): value is ModelKey {
  return Object.hasOwn(MODEL_PINS, value);
}

/** Pin names the app defines in {@link MODEL_PINS}. */
export function modelPinKeys(): string[] {
  return Object.keys(MODEL_PINS);
}

/** Check a model name from storage or a request. Throws when it is neither a pin nor a catalog id. */
export function parseModelKey(value: string): ModelKey {
  if (isModelPin(value)) return value;
  assertAllowedAgentModelSlug(value);
  return value as ModelKey;
}

export function toModelSelection(key: ModelKey): ModelSelection {
  return MODEL_PINS[key] ?? { id: key };
}

/** Durable string form of a resolved SDK selection: base id plus its parameters. */
export function formatModelSelection(selection: ModelSelection): string {
  return JSON.stringify(selection);
}

/** Durable string form of the selection a key sends: base id plus its parameters. */
export function formatEffectiveModel(key: ModelKey): string {
  return formatModelSelection(toModelSelection(key));
}
