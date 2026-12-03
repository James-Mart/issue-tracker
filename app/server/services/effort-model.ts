import { isAvailableModelKey, readDiscriminator } from "../discriminator.js";
import type { PlanLevel } from "../discriminator-levels.js";
import type { Effort } from "../schemas/effort.js";
import type { DiscriminatorMatrices } from "../schemas/discriminator.js";
import { isEffortDirectory, readEffort } from "./effort-store.js";
import { ModelResolutionError } from "./errors.js";
import type { ModelKey } from "./model-selection.js";

/** The role whose model follows the Effort it is spawned for. */
export const PLANNER_ROLE = "issue-tracker-planner";

type PlanMatrix = DiscriminatorMatrices["plan"];
type PlanScore = "novelty" | "blastRadius";

/** Where an Effort's planner model comes from: its `plan` cell, or nowhere yet. */
export type EffortModelSource =
  | {
      from: "cell";
      novelty: PlanLevel;
      blastRadius: PlanLevel;
      key: string;
    }
  | { from: "unscored"; missing: PlanScore[] };

export function locateEffortModel(effort: Effort, plan: PlanMatrix): EffortModelSource {
  const { novelty, blastRadius } = effort;
  if (novelty === undefined || blastRadius === undefined) {
    const missing: PlanScore[] = [];
    if (novelty === undefined) missing.push("novelty");
    if (blastRadius === undefined) missing.push("blastRadius");
    return { from: "unscored", missing };
  }
  return {
    from: "cell",
    novelty,
    blastRadius,
    key: plan[novelty][blastRadius],
  };
}

/**
 * The model an Effort's planner runs on: the `plan` cell at its `novelty` and
 * `blastRadius`. Reads the Effort and `discriminator.json` on every call.
 * Throws {@link ModelResolutionError} when either score is missing or the
 * cell's value is unavailable. The message names the plan cell.
 */
export function resolvePlannerModel(effortId: string): ModelKey {
  return modelForEffort(readEffort(effortId));
}

/** The planner's spawn model: the Effort's resolved model, or undefined when `issueId` is not an Effort. */
export function resolvePlannerSpawnModel(issueId: string): ModelKey | undefined {
  if (!isEffortDirectory(issueId)) return undefined;
  return resolvePlannerModel(issueId);
}

function modelForEffort(effort: Effort): ModelKey {
  const source = locateEffortModel(effort, readDiscriminator().plan);
  if (source.from === "unscored") {
    throw new ModelResolutionError(
      `Effort "${effort.id}": plan cell is missing ${source.missing.join(" and ")}`,
    );
  }
  if (!isAvailableModelKey(source.key)) {
    throw new ModelResolutionError(
      `Effort "${effort.id}": plan cell novelty=${source.novelty} blastRadius=${source.blastRadius} holds unavailable model "${source.key}"`,
    );
  }
  return source.key;
}
