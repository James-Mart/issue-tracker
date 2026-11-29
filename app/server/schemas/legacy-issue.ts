import { z } from "zod";
import { MERGE_POLICIES } from "../issue-constants.js";
import {
  executionGateSchema,
  formatZodError,
  projectSchema,
  RETRO_STATUSES,
  reviewIssueSchema,
  rootSchema,
  storySchema,
  taskSchema,
} from "./issue.js";
import { placementChainSchema } from "./placement-chain.js";

/**
 * Top-level `issue.json` records as they stood before the store was
 * regrouped into Efforts. Only the startup migrations read these; the live
 * schema in `issue.ts` no longer has the Idea, Outline, or Epic kinds.
 */

const nonEmpty = z.string().min(1);

const assignmentLabels = z.array(nonEmpty).optional();

const timestamps = {
  createdAt: nonEmpty,
  updatedAt: nonEmpty,
};

const orderField = { order: z.number().int().nonnegative().default(0) };

const sourceOutlineSchema = z
  .object({
    outline: nonEmpty,
    version: z.number().int().positive(),
  })
  .strict();

const sourceFields = {
  sourceIdea: z.string().optional(),
  sourceOutline: sourceOutlineSchema.optional(),
};

/** What an Epic or a project-level Story carried as a work root. */
const workRootFields = {
  mergeBaseOverride: z.string().optional(),
  mergePolicy: z.enum(MERGE_POLICIES).optional(),
  workQueuedAt: z.string().optional(),
  workQueuePosition: z.number().int().positive().optional(),
  workParkedAt: z.string().optional(),
  workResumeNote: z.string().optional(),
  releasedAt: nonEmpty.optional(),
};

const legacyEpicSchema = z.object({
  id: nonEmpty,
  kind: z.literal("epic"),
  partOf: nonEmpty,
  title: nonEmpty,
  needsAttention: z.boolean().default(false),
  attentionReason: z.string().nullable().default(null),
  archived: z.boolean().default(false),
  blockedBy: z.array(z.string()).default([]),
  retro: z.enum(RETRO_STATUSES).optional(),
  labels: assignmentLabels,
  ...workRootFields,
  ...sourceFields,
  ...orderField,
  ...timestamps,
});

const legacyIdeaSchema = z.object({
  id: nonEmpty,
  kind: z.literal("idea"),
  partOf: nonEmpty,
  title: nonEmpty,
  archived: z.boolean().default(false),
  decompositionGate: z.boolean().default(false),
  executionGate: executionGateSchema.default("auto"),
  outOfBand: z.boolean().default(false),
  mergeBase: nonEmpty.optional(),
  mergePolicy: z.enum(MERGE_POLICIES).optional(),
  codeApprovalRequired: z.boolean().optional(),
  stakeholder: z.string().optional(),
  planQueuedAt: z.string().optional(),
  labels: assignmentLabels,
  ...orderField,
  ...timestamps,
});

const legacyOutlineSchema = z.object({
  id: nonEmpty,
  kind: z.literal("outline"),
  partOf: nonEmpty,
  title: nonEmpty,
  bodyVersion: z.number().int().positive(),
  sourceIdea: z.string().optional(),
  executionGate: executionGateSchema.optional(),
  codeApprovalRequired: z.boolean().optional(),
  mergeBase: nonEmpty.optional(),
  mergePolicy: z.enum(MERGE_POLICIES).optional(),
  outOfBand: z.boolean().optional(),
  concludedAt: nonEmpty.optional(),
  placementChain: placementChainSchema.optional(),
  archived: z.boolean().default(false),
  ...orderField,
  ...timestamps,
});

const legacyIssueSchema = z.discriminatedUnion("kind", [
  projectSchema,
  legacyEpicSchema,
  legacyIdeaSchema,
  rootSchema,
  storySchema.extend({ ...sourceFields, ...workRootFields }),
  taskSchema.extend(sourceFields),
  reviewIssueSchema,
  legacyOutlineSchema,
]);

export type LegacyIssue = z.infer<typeof legacyIssueSchema>;
export type LegacyIssueKind = LegacyIssue["kind"];
export type LegacyIssueOfKind<K extends LegacyIssueKind> = Extract<LegacyIssue, { kind: K }>;

export type LegacyParseResult =
  | { ok: true; issue: LegacyIssue }
  | { ok: false; message: string };

export function parseLegacyIssue(raw: unknown): LegacyParseResult {
  const result = legacyIssueSchema.safeParse(raw);
  if (result.success) return { ok: true, issue: result.data };
  return { ok: false, message: formatZodError(result.error, "invalid issue.json") };
}
