import { z } from "zod";
import { decomposerSlotSchema } from "./app-config.js";
import { kebabId } from "./issue.js";

const shapedStorySchema = z
  .object({
    kind: z.literal("story"),
    id: kebabId,
    title: z.string().min(1, "title is required"),
    description: z.string().min(1, "description is required"),
    stackedOn: kebabId.optional(),
  })
  .strict();

export type ShapedStory = z.infer<typeof shapedStorySchema>;

/**
 * The lowest Story `copyOf` of an unfinished chain in the source work root.
 * Apply copies that chain, and its copy is stacked on `stackedOn`.
 */
const copiedChainSchema = z
  .object({
    kind: z.literal("story"),
    copyOf: kebabId,
    stackedOn: kebabId,
  })
  .strict();

export type CopiedChain = z.infer<typeof copiedChainSchema>;

export type ProposedStory = ShapedStory | CopiedChain;

export function isCopiedChain(story: ProposedStory): story is CopiedChain {
  return "copyOf" in story;
}

/**
 * An entry naming `copyOf` is parsed as a copied chain and any other as a
 * shaped Story, so an error points at the intended entry's fields.
 */
const proposedStorySchema = z.unknown().transform((value, ctx): ProposedStory => {
  const schema =
    value !== null && typeof value === "object" && "copyOf" in value
      ? copiedChainSchema
      : shapedStorySchema;
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  for (const { message, path } of parsed.error.issues) {
    ctx.addIssue({ code: "custom", message, path });
  }
  return z.NEVER;
});

/**
 * A shape proposal: the Stories of work root `root`, flat and in stack order.
 * A shaped Story has no Tasks; a copied chain brings the source Stories it
 * copies with their Tasks. An entry's `stackedOn` names its fork point.
 * `leftOut`, when present, names what a derived work root leaves out of its
 * source's change; without it, the proposal carries the whole change.
 */
export const proposalDocSchema = z
  .object({
    root: kebabId,
    leftOut: z.string().min(1, "leftOut must not be empty").optional(),
    children: z.array(proposedStorySchema).min(1, "a proposal holds at least one Story"),
  })
  .strict();

export type ProposalDoc = z.infer<typeof proposalDocSchema>;

export const SHAPE_GATES = ["on", "off"] as const;
export type ShapeGate = (typeof SHAPE_GATES)[number];
export const shapeGateSchema = z.enum(SHAPE_GATES);

const conversationId = z.string().min(1);

/**
 * `<effortId>/roots/<rootId>/proposals/<slot>.json`: the proposal saved in
 * this slot, the decomposer conversation that shapes it, or both.
 */
export const proposalSlotRecordSchema = z.union([
  z
    .object({
      conversationId: conversationId.optional(),
      proposal: proposalDocSchema,
      savedAt: z.string().min(1),
    })
    .strict(),
  z.object({ conversationId }).strict(),
]);

export type ProposalSlotRecord = z.infer<typeof proposalSlotRecordSchema>;

/**
 * `<effortId>/roots/<rootId>/proposals/fill.json`: the decomposer conversation
 * filling the work root after a proposal was applied.
 */
export const fillSessionRecordSchema = z.object({ conversationId }).strict();

export type FillSessionRecord = z.infer<typeof fillSessionRecordSchema>;

/** Body of `POST /api/issues/:rootId/proposals/approve`. */
export const approveProposalBodySchema = z
  .object({ slot: decomposerSlotSchema.optional() })
  .strict();

/** Body of `PUT /api/issues/:rootId/proposals/:slot`. */
export const saveProposalBodySchema = z
  .object({
    proposal: z.unknown(),
    shapeGate: shapeGateSchema,
  })
  .strict();
