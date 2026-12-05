import { z } from "zod";
import {
  PLACEMENT_ACTIONS,
  PLACEMENT_STEPS,
  type PlacementAction,
  type PlacementStep,
} from "../../src/features/issues/lib/placement-actions.js";
import { shapeGateSchema } from "./work-root-proposal.js";

export { PLACEMENT_ACTIONS };
export type { PlacementAction, PlacementStep };

const nonEmpty = z.string().min(1);

/**
 * One in-progress placement on an outline or an Effort. `version` is the
 * latest outline version when the chain started; a later save does not move
 * it. `from` is the version the root covered then, absent when part of an
 * Effort root covers no version. `shapeGate` is the shape gate an Update's
 * decomposer saves its proposal with. `conversationId` is the session running
 * `step`; absent, the step waits for the launcher to start it.
 */
export const placementChainSchema = z
  .object({
    root: nonEmpty,
    action: z.enum(PLACEMENT_ACTIONS),
    from: z.number().int().positive().optional(),
    version: z.number().int().positive(),
    shapeGate: shapeGateSchema.optional(),
    step: z.enum(PLACEMENT_STEPS),
    conversationId: nonEmpty.optional(),
  })
  .strict();

export type PlacementChain = z.infer<typeof placementChainSchema>;
