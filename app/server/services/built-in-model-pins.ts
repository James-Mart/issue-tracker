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

/** Build the SDK `ModelSelection` for a pin's base model and full parameter set. */
export function pinToModelSelection(
  pin: Pick<BuiltInPinDefinition, "baseModel" | "params">,
): ModelSelection {
  return pin.params.length > 0
    ? { id: pin.baseModel, params: [...pin.params] }
    : { id: pin.baseModel };
}

/**
 * Built-in model pins defined in code. Each names one SDK catalog base model
 * and sets one advertised value for every parameter that base model advertises.
 *
 * Everything beyond the base id travels in `params` as `{ id, value }` string
 * pairs because the SDK builds its request from `id` and `params` alone — any
 * top-level parameter key or unrecognized pair is ignored silently.
 */
export const BUILT_IN_PINS: readonly BuiltInPinDefinition[] = [
  {
    id: "composer-2.5",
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
    id: "cursor-grok-4.5",
    baseModel: "grok-4.5",
    params: [
      { id: "effort", value: "high" },
      { id: "fast", value: "true" },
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
