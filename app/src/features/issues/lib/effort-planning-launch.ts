import { planSettingsPrompt, type PlanSettings } from "./outline-planning-launch";

/** Mode of a server-launched planning session on an Effort. */
export type EffortPlanningMode =
  | { kind: "grill" }
  | { kind: "auto-plan"; stakeholder: string }
  | { kind: "follow-up"; version: number; brief: string };

/** First prompt carrying the Effort's arguments for one planning mode. */
export function effortPlanningSessionMessage(
  effort: PlanSettings & { id: string; decompositionGate: boolean },
  mode: EffortPlanningMode,
): string {
  const prefix = `Effort: \`${effort.id}\`.`;
  const settings =
    `Decomposition gate: \`${effort.decompositionGate}\`. ` +
    planSettingsPrompt(effort);
  if (mode.kind === "auto-plan") {
    return `${prefix} Stakeholder model: ${mode.stakeholder}. ${settings}`;
  }
  if (mode.kind === "follow-up") {
    return (
      `${prefix} Version: \`${mode.version}\`. ${settings}\n` +
      `Brief:\n${mode.brief}`
    );
  }
  return `${prefix} ${settings}`;
}
