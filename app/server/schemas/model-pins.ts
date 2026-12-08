import { z } from "zod";
import { formatZodError, kebabId } from "./issue.js";

const pinParamSchema = z
  .object({
    id: z.string().min(1),
    value: z.string().min(1),
  })
  .strict();

const pinNicknameSchema = z.string().min(1);
const baseModelSchema = z.string().min(1);

const settingsPinSchema = z
  .object({
    id: kebabId,
    nickname: pinNicknameSchema.optional(),
    baseModel: baseModelSchema,
    params: z.array(pinParamSchema),
  })
  .strict();

const builtInOverrideSchema = z
  .object({
    id: z.string().min(1),
    nickname: pinNicknameSchema.optional(),
    params: z.array(pinParamSchema),
  })
  .strict();

/** `model-pins.json`: settings pins and built-in overrides, install-wide. */
export const modelPinStoreSchema = z
  .object({
    pins: z.array(settingsPinSchema),
    overrides: z.array(builtInOverrideSchema),
  })
  .strict();

export type ModelPinStore = z.infer<typeof modelPinStoreSchema>;
export type SettingsPinRecord = ModelPinStore["pins"][number];
export type BuiltInOverrideRecord = ModelPinStore["overrides"][number];

/** Body of `POST /api/model-pins`: the settings pin as stored. */
export const createModelPinBodySchema = settingsPinSchema;

/** Body of `PATCH /api/model-pins/:id`. A `null` nickname clears it. */
export const editModelPinBodySchema = z
  .object({
    nickname: pinNicknameSchema.nullable().optional(),
    baseModel: baseModelSchema.optional(),
    params: z.array(pinParamSchema).optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.nickname !== undefined ||
      body.baseModel !== undefined ||
      body.params !== undefined,
    { message: "edit names no field (nickname, baseModel, or params)" },
  );

/** Body of `DELETE /api/model-pins/:id`; a referenced pin needs `replacement`. */
export const deleteModelPinBodySchema = z
  .object({
    replacement: z.string().min(1).optional(),
  })
  .strict();

export type CreateModelPinBody = z.infer<typeof createModelPinBodySchema>;
export type EditModelPinBody = z.infer<typeof editModelPinBodySchema>;
export type DeleteModelPinBody = z.infer<typeof deleteModelPinBodySchema>;

export type ModelPinStoreParseResult =
  | { ok: true; store: ModelPinStore }
  | { ok: false; message: string };

export function parseModelPinStore(raw: unknown): ModelPinStoreParseResult {
  const result = modelPinStoreSchema.safeParse(raw);
  if (result.success) return { ok: true, store: result.data };
  return {
    ok: false,
    message: formatZodError(result.error, "invalid model-pins.json"),
  };
}
