import {
  readAppConfig,
  writeDecomposerModelSlot,
  type ReadAppConfigOptions,
} from "../app-config.js";
import type { DecomposerModels, DecomposerSlot } from "../schemas.js";
import { assertWritablePin, type ReadPinsOptions } from "./model-pins.js";

const UNCONFIGURED_DECOMPOSER_MODELS: DecomposerModels = {
  primary: "claude-opus-5-5-thinking-high",
  secondary: "gemini-4-neon-high",
};

function resolveDecomposerModels(
  stored: { primary?: string; secondary?: string } | undefined,
): DecomposerModels {
  return {
    primary: stored?.primary ?? UNCONFIGURED_DECOMPOSER_MODELS.primary,
    secondary: stored?.secondary ?? UNCONFIGURED_DECOMPOSER_MODELS.secondary,
  };
}

/** Stored decomposer models. An unset slot is the built-in model for that slot. */
export function decomposerModels(
  options: ReadAppConfigOptions = {},
): DecomposerModels {
  return resolveDecomposerModels(readAppConfig(options).decomposer);
}

export type SetDecomposerModelOptions = ReadAppConfigOptions & ReadPinsOptions;

/** Persist one slot. `pinId` must name an available model pin. */
export function setDecomposerModel(
  slot: DecomposerSlot,
  pinId: string,
  options: SetDecomposerModelOptions = {},
): DecomposerModels {
  const pin = assertWritablePin(pinId, options);
  const written = writeDecomposerModelSlot(slot, pin, options);
  return resolveDecomposerModels(written.decomposer);
}
