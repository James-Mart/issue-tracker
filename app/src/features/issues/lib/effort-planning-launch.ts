import { skillPath } from "@/lib/plugin-paths";
import { planSettingsPrompt, type PlanSettings } from "./outline-planning-launch";
import { planningSessionMessage } from "./planning-launch";

/** A follow-up planning session: the brief and the outline version it was written against. */
export type EffortPlanningFollowUp = { version: number; brief: string };

/**
 * First prompt for a planning session on an Effort. Without a follow-up the
 * session grills the Effort's idea, under auto-plan when the Effort has a
 * stakeholder.
 */
export function effortPlanningSessionMessage(
  effort: PlanSettings & {
    id: string;
    decompositionGate: boolean;
    stakeholder?: string;
  },
  followUp?: EffortPlanningFollowUp,
): string {
  const settings =
    `Decomposition gate: \`${effort.decompositionGate}\`. ` +
    planSettingsPrompt(effort);
  if (followUp === undefined) {
    return (
      `${planningSessionMessage(effort.id, effort.stakeholder)} ` +
      `Effort: \`${effort.id}\`. ${settings}`
    );
  }
  return (
    `Start a new planning session on ${effort.id} in the issue tracker. ` +
    `Read ${skillPath("issue-tracker-plan")} and follow it. ` +
    `Effort: \`${effort.id}\`. Version: \`${followUp.version}\`. ${settings}\n` +
    `Brief:\n${followUp.brief}`
  );
}
