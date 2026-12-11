import { z } from "zod";
import { planLevels } from "../discriminator-levels.js";
import { MERGE_POLICIES } from "../issue-constants.js";
import { executionGateSchema, formatZodError } from "./issue.js";
import { placementChainSchema } from "./placement-chain.js";

const nonEmpty = z.string().min(1);

// Plan settings live once, on the Effort. Defaults match an Idea's gates.
export const effortSchema = z
  .object({
    id: nonEmpty,
    title: nonEmpty,
    partOf: nonEmpty,
    archived: z.boolean().default(false),
    labels: z.array(nonEmpty).optional(),
    stakeholder: nonEmpty.optional(),
    novelty: z.enum(planLevels).optional(),
    blastRadius: z.enum(planLevels).optional(),
    needsAttention: z.boolean().default(false),
    attentionReason: z.string().nullable().default(null),
    decompositionGate: z.boolean().default(false),
    executionGate: executionGateSchema.default("auto"),
    codeApprovalRequired: z.boolean().optional(),
    outOfBand: z.boolean().default(false),
    mergeBase: nonEmpty.optional(),
    mergePolicy: z.enum(MERGE_POLICIES).optional(),
    planQueuedAt: nonEmpty.optional(),
    concludedAt: nonEmpty.optional(),
    // System-written while a per-root Update, Reconcile only, or Polish only chain is in progress.
    placementChain: placementChainSchema.optional(),
    // System-written: how many work roots the Effort has had, archived and
    // deleted ones included. Absent until the first numbered work root.
    workRootCount: z.number().int().nonnegative().optional(),
  })
  .strict();

export type Effort = z.infer<typeof effortSchema>;

export type EffortParseResult =
  | { ok: true; effort: Effort }
  | { ok: false; message: string };

export function parseEffort(raw: unknown): EffortParseResult {
  const result = effortSchema.safeParse(raw);
  if (result.success) return { ok: true, effort: result.data };
  return { ok: false, message: formatZodError(result.error, "invalid effort.json") };
}

export const effortCreateBodySchema = z
  .object({
    kind: z.literal("effort"),
    title: z.string().trim().min(1),
    partOf: nonEmpty,
    description: z.string().optional(),
    stakeholder: nonEmpty.optional(),
    decompositionGate: z.boolean().optional(),
    executionGate: executionGateSchema.optional(),
    codeApprovalRequired: z.boolean().optional(),
    outOfBand: z.boolean().optional(),
    mergeBase: nonEmpty.optional(),
    mergePolicy: z.enum(MERGE_POLICIES).optional(),
  })
  .strict();

export type EffortCreateBody = z.infer<typeof effortCreateBodySchema>;

export const effortPlanPatchSchema = z
  .object({
    decompositionGate: z.boolean().optional(),
    executionGate: executionGateSchema.optional(),
    codeApprovalRequired: z.boolean().optional(),
    outOfBand: z.boolean().optional(),
    mergeBase: nonEmpty.nullable().optional(),
    mergePolicy: z.enum(MERGE_POLICIES).nullable().optional(),
  })
  .strict();

export type EffortPlanPatch = z.infer<typeof effortPlanPatchSchema>;

export const effortPatchBodySchema = effortPlanPatchSchema
  .extend({
    archived: z.boolean().optional(),
    labels: z.array(nonEmpty).optional(),
    stakeholder: nonEmpty.nullable().optional(),
    novelty: z.enum(planLevels).nullable().optional(),
    blastRadius: z.enum(planLevels).nullable().optional(),
    needsAttention: z.boolean().optional(),
    attentionReason: z.string().nullable().optional(),
    ideaText: z.string().optional(),
    notesText: z.string().optional(),
  })
  .strict();

export type EffortPatchBody = z.infer<typeof effortPatchBodySchema>;
