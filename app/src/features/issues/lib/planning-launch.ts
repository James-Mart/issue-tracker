import { MANUAL_STAKEHOLDER_LABEL } from "@server/fields";
import type { AgentModel } from "@/features/agents/api/client";
import { skillPath } from "@/lib/plugin-paths";

/** Session title for a planning run on an Idea. */
export function planningSessionTitle(ideaTitle: string): string {
  return `Plan ${ideaTitle}`;
}

/**
 * Root-agent model: stakeholder slug when set, else fallbackCatalogId.
 * @param fallbackCatalogId Catalog id used when stakeholder is unset.
 */
export function planningSessionModel(
  stakeholder: string | undefined,
  fallbackCatalogId: string,
): string {
  return stakeholder ?? fallbackCatalogId;
}

/** First prompt naming the Idea or Effort id and skill to load. */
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

export type PlanningLaunchCopy = {
  title: string;
  detail: string;
  actionLabel: string;
};

/** Catalog display name, the stored slug, or the manual-planning label when unset. */
export function stakeholderDisplayName(
  stakeholder: string | undefined,
  models: readonly AgentModel[],
): string {
  if (!stakeholder) return MANUAL_STAKEHOLDER_LABEL;
  return models.find((model) => model.id === stakeholder)?.displayName ?? stakeholder;
}

/** ShellState copy and primary action label from the current stakeholder field. */
export function planningLaunchCopy(
  stakeholder: string | undefined,
  models: readonly AgentModel[] = [],
): PlanningLaunchCopy {
  if (stakeholder) {
    const name = stakeholderDisplayName(stakeholder, models);
    return {
      title: "No planning session.",
      detail: `Start auto-plan with ${name} as stakeholder. It answers the grill.`,
      actionLabel: `Start auto-plan on ${name}`,
    };
  }
  return {
    title: "No planning session.",
    detail:
      "Start a planning grill — you answer the questions in this channel.",
    actionLabel: "Start planning grill",
  };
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
