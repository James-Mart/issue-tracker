import { z } from "zod";
import {
  implementLevels,
  planLevels,
} from "../discriminator-levels.js";
import { formatZodError } from "./issue.js";

export { implementLevels, planLevels };
export type { ImplementLevel, PlanLevel } from "../discriminator-levels.js";

const implementLevelSchema = z.enum(implementLevels);
const planLevelSchema = z.enum(planLevels);
export const modelKeySchema = z.string().min(1);

const implementRowSchema = z
  .object({
    low: modelKeySchema,
    mid: modelKeySchema,
    high: modelKeySchema,
  })
  .strict();

const planRowSchema = z
  .object({
    low: modelKeySchema,
    high: modelKeySchema,
  })
  .strict();

export const discriminatorSchema = z
  .object({
    implement: z
      .object({
        low: implementRowSchema,
        mid: implementRowSchema,
        high: implementRowSchema,
      })
      .strict(),
    plan: z
      .object({
        low: planRowSchema,
        high: planRowSchema,
      })
      .strict(),
  })
  .strict();

/** Body of `PUT /api/discriminator/:matrix/:row/:column`. */
export const discriminatorCellBodySchema = z
  .object({
    value: modelKeySchema,
  })
  .strict();

export type DiscriminatorMatrices = z.infer<typeof discriminatorSchema>;

export type DiscriminatorParseResult =
  | { ok: true; matrices: DiscriminatorMatrices }
  | { ok: false; message: string };

/** Payload on the `discriminator` multiplex topic when `discriminator.json` changes. */
export type DiscriminatorEvent = {
  type: "change";
};

export function parseDiscriminator(raw: unknown): DiscriminatorParseResult {
  const result = discriminatorSchema.safeParse(raw);
  if (result.success) return { ok: true, matrices: result.data };
  return {
    ok: false,
    message: formatZodError(result.error, "invalid discriminator.json"),
  };
}
