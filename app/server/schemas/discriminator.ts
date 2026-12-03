import { z } from "zod";
import { formatZodError } from "./issue.js";

export const implementLevels = ["low", "mid", "high"] as const;
export const planLevels = ["low", "high"] as const;

const implementLevelSchema = z.enum(implementLevels);
const planLevelSchema = z.enum(planLevels);
const modelKeySchema = z.string().min(1);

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

export type ImplementLevel = (typeof implementLevels)[number];
export type PlanLevel = (typeof planLevels)[number];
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
