import { z } from "zod";
import { DECOMPOSER_SLOTS } from "../decomposer-slots.js";
import { formatZodError } from "./issue.js";

export { DECOMPOSER_SLOTS, type DecomposerSlot } from "../decomposer-slots.js";

// --- App config (peer of issues/; runtime-edited settings) ---

export const backupConfigSchema = z.object({
  remote: z.string().nullable(),
  enabled: z.boolean(),
});

export const backupPutBodySchema = z
  .object({
    remote: z.string(),
    enabled: z.boolean(),
  })
  .strict();

export type BackupPutBody = z.infer<typeof backupPutBodySchema>;

export const decomposerSlotSchema = z.enum(DECOMPOSER_SLOTS);

/** One slot may be absent; the reader fills that slot from the built-in default. */
export const storedDecomposerModelsSchema = z
  .object({
    primary: z.string().min(1).optional(),
    secondary: z.string().min(1).optional(),
  })
  .strict();

/** Resolved primary and secondary ids returned to callers. */
export const decomposerModelsSchema = z
  .object({
    primary: z.string(),
    secondary: z.string(),
  })
  .strict();

export type DecomposerModels = z.infer<typeof decomposerModelsSchema>;

export const decomposerModelPutBodySchema = z
  .object({
    modelId: z.string().min(1),
  })
  .strict();

export const appConfigSchema = z
  .object({
    backup: backupConfigSchema.optional(),
    decomposer: storedDecomposerModelsSchema.optional(),
  })
  .passthrough();

export type BackupConfig = z.infer<typeof backupConfigSchema>;
export type AppConfig = z.infer<typeof appConfigSchema>;

export type AppConfigParseResult =
  | { ok: true; config: AppConfig }
  | { ok: false; message: string };

export function parseAppConfig(raw: unknown): AppConfigParseResult {
  const result = appConfigSchema.safeParse(raw);
  if (result.success) return { ok: true, config: result.data };
  return {
    ok: false,
    message: formatZodError(result.error, "invalid app-config.json"),
  };
}
