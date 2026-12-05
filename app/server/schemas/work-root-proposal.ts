import { z } from "zod";
import { decomposerSlotSchema } from "./app-config.js";
import { kebabId } from "./issue.js";

const proposedStorySchema = z
  .object({
    kind: z.literal("story"),
    id: kebabId,
    title: z.string().min(1, "title is required"),
    description: z.string().min(1, "description is required"),
    stackedOn: kebabId.optional(),
  })
  .strict();

export type ProposedStory = z.infer<typeof proposedStorySchema>;

/**
 * A shape proposal: the Stories of work root `root`, flat and in stack order,
 * with no Tasks. A Story's `stackedOn` names its fork point.
 */
export const proposalDocSchema = z
  .object({
    root: kebabId,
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
