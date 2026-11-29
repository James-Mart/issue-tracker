import { MANUAL_STAKEHOLDER_LABEL } from "@server/fields";
import type { AgentModel } from "@/features/agents/api/client";
import { skillPath } from "@/lib/plugin-paths";

/** Session title for a planning run on an Effort. */
export function planningSessionTitle(effortTitle: string): string {
  return `Plan ${effortTitle}`;
}

/** First prompt naming the Effort id and skill to load. */
export function planningSessionMessage(
  planId: string,
  stakeholder: string | undefined,
): string {
  if (stakeholder) {
    return (
      `Plan ${planId} in the issue tracker using the issue-tracker-auto-plan skill. ` +
      `Read ${skillPath("issue-tracker-auto-plan")} and follow it. ` +
      `Stakeholder model: ${stakeholder}.`
    );
  }
  return (
    `Plan ${planId} in the issue tracker using the issue-tracker-plan skill. ` +
    `Read ${skillPath("issue-tracker-plan")} and follow it.`
  );
}

/** Catalog display name, the stored slug, or the manual-planning label when unset. */
export function stakeholderDisplayName(
  stakeholder: string | undefined,
  models: readonly AgentModel[],
): string {
  if (!stakeholder) return MANUAL_STAKEHOLDER_LABEL;
  return models.find((model) => model.id === stakeholder)?.displayName ?? stakeholder;
}

/** Preferred agent chat model when the catalog lists it. */
export const COMPOSER_25_MODEL_ID = "composer-2.5";

/** Returns a catalog id when `models` contains it. */
export function agentModelIdIfListed(
  models: readonly AgentModel[],
  id: string,
): string | undefined {
  return models.find((model) => model.id === id)?.id;
}

/** Default conversation model: first listed agent model. */
export function defaultConversationModel(
  models: readonly AgentModel[],
): string | undefined {
  return models[0]?.id;
}
