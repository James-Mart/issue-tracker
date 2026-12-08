import type { AgentModel } from "@/features/agents/api/client";
import { skillPath } from "@/lib/plugin-paths";
import { COMPOSER_25_PIN_ID } from "@server/services/built-in-model-pins";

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
      `Effort: \`${planId}\`. Plan it in the issue tracker using the issue-tracker-auto-plan skill. ` +
      `Read ${skillPath("issue-tracker-auto-plan")} and follow it. ` +
      `Stakeholder model: ${stakeholder}.`
    );
  }
  return (
    `Effort: \`${planId}\`. Plan it in the issue tracker using the issue-tracker-plan skill. ` +
    `Read ${skillPath("issue-tracker-plan")} and follow it.`
  );
}

/** Preferred agent chat model when the catalog lists it. */
export const COMPOSER_25_MODEL_ID = COMPOSER_25_PIN_ID;

/** Returns a catalog id when `models` contains it. */
export function agentModelIdIfListed(
  models: readonly AgentModel[],
  id: string,
): string | undefined {
  return models.find((model) => model.id === id)?.id;
}
