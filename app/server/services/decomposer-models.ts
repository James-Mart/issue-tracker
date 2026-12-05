import { assertAllowedAgentModelSlug } from "../agent-model-slugs.js";
import {
  readAppConfig,
  writeDecomposerModelSlot,
  type ReadAppConfigOptions,
} from "../app-config.js";
import type { DecomposerModels, DecomposerSlot } from "../schemas.js";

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

/** Persist one slot. `modelId` must be in the agent model catalog. */
export function setDecomposerModel(
  slot: DecomposerSlot,
  modelId: string,
  options: ReadAppConfigOptions = {},
): DecomposerModels {
  assertAllowedAgentModelSlug(modelId);
  const written = writeDecomposerModelSlot(slot, modelId, options);
  return resolveDecomposerModels(written.decomposer);
}
