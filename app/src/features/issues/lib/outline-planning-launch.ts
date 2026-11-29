import { agentBodyPath, skillPath } from "@/lib/plugin-paths";
import type { OutlineSessionRole } from "@server/schemas";
import { planningSessionTitle } from "./planning-launch";

/**
 * Session root model. Matches the planner wrapper pins:
 * Opus when the source Idea's stakeholder is an Opus model, otherwise Grok.
 */
export const OUTLINE_PLANNING_GROK_MODEL = "cursor-grok-4.7";
export const OUTLINE_PLANNING_OPUS_MODEL = "claude-opus-5-5-thinking-high";

/** Execution gate for one root. `on` waits for a human start; `off` queues the root at release. */
export type OutlineExecutionGate = "on" | "off";

/**
 * Execution gate from the outline's stored settings, as release applies it
 * and a decomposer run is told it. `auto` follows `codeApprovalRequired`:
 * required waits, otherwise start.
 */
export function resolveExecutionGate(
  executionGate: "auto" | boolean | undefined,
  codeApprovalRequired: boolean | undefined,
): OutlineExecutionGate {
  if (executionGate === true) return "on";
  if (executionGate === false) return "off";
  return codeApprovalRequired === true ? "on" : "off";
}

/** Session title for a run on an outline. A decomposer in update mode reads `Update`. */
export function outlinePlanningSessionTitle(
  role: OutlineSessionRole,
  outlineTitle: string,
  decomposerMode?: "update",
): string {
  if (role === "planner") return planningSessionTitle(outlineTitle);
  if (role === "reconcile" || role === "reconciler") return `Reconcile ${outlineTitle}`;
  if (role === "polish") return `Polish ${outlineTitle}`;
  if (role === "check") return `Check ${outlineTitle}`;
  if (role === "mockup-author") return `Mockups ${outlineTitle}`;
  if (decomposerMode === "update") return `Update ${outlineTitle}`;
  return `Decompose ${outlineTitle}`;
}

/** Opus pin when `stakeholder` names an Opus model; Grok otherwise. */
export function outlinePlanningSessionModel(
  stakeholder: string | undefined,
): string {
  if (stakeholder !== undefined && stakeholder.toLowerCase().includes("opus")) {
    return OUTLINE_PLANNING_OPUS_MODEL;
  }
  return OUTLINE_PLANNING_GROK_MODEL;
}

/** Prompt text for one optional plan field. An omitted field is `unset`. */
function planSettingPromptLabel(value: string | boolean | undefined): string {
  if (value === undefined) return "unset";
  return String(value);
}

export type PlanSettings = {
  executionGate?: "auto" | boolean;
  codeApprovalRequired?: boolean;
  mergeBase?: string;
  mergePolicy?: string;
  outOfBand?: boolean;
};

/** The plan settings a planner's opening prompt states. */
export function planSettingsPrompt(settings: PlanSettings): string {
  return (
    `Execution gate: \`${planSettingPromptLabel(settings.executionGate)}\`. ` +
    `Code approval required: \`${planSettingPromptLabel(settings.codeApprovalRequired)}\`. ` +
    `Merge base: \`${planSettingPromptLabel(settings.mergeBase)}\`. ` +
    `Merge policy: \`${planSettingPromptLabel(settings.mergePolicy)}\`. ` +
    `Out of band: \`${planSettingPromptLabel(settings.outOfBand)}\`.`
  );
}

/**
 * First prompt for a new planner session. Plan settings come from the
 * outline; `brief` is the revision the grill starts from. `researchStory`
 * names the Story whose worktree or merge base the planner reads.
 */
export function outlineNewPlanningSessionMessage(
  outline: PlanSettings & { id: string; bodyVersion: number },
  brief: string,
  researchStory?: string,
): string {
  const research =
    researchStory === undefined ? "" : ` Research story: \`${researchStory}\`.`;
  return (
    `Start a new planning session on ${outline.id} in the issue tracker. ` +
    `Read ${skillPath("issue-tracker-plan")} and follow it. ` +
    `Outline: \`${outline.id}\`. Version: \`${outline.bodyVersion}\`. ` +
    `${planSettingsPrompt(outline)}${research}\n` +
    `Brief:\n${brief}`
  );
}

/** First prompt for a decomposer session on one outline version. */
export function outlineDecomposerSessionMessage(input: {
  outlineId: string;
  version: number;
  executionGate: OutlineExecutionGate;
  mergePolicy?: string;
  /** Saved version the new root covers through `version`. */
  from?: number;
}): string {
  const from =
    input.from === undefined ? "" : ` From: \`${input.from}\`.`;
  const message =
    `Decompose ${input.outlineId} in the issue tracker. ` +
    `Read ${agentBodyPath("_issue-tracker-decomposer")} and follow it. ` +
    `Mode: \`decompose\`. ` +
    `Outline: \`${input.outlineId}\`. Version: \`${input.version}\`.` +
    `${from} ` +
    `Execution gate: \`${input.executionGate}\`.`;
  if (!input.mergePolicy) return message;
  return `${message} Merge policy: \`${input.mergePolicy}\`.`;
}

/** First prompt for a decomposer placing new outline work on one existing root. */
export function outlineDecomposerUpdateSessionMessage(input: {
  outlineId: string;
  version: number;
  rootId: string;
}): string {
  return (
    `Update ${input.rootId} from ${input.outlineId} in the issue tracker. ` +
    `Read ${agentBodyPath("_issue-tracker-decomposer")} and follow it. ` +
    `Mode: \`update\`. ` +
    `Outline: \`${input.outlineId}\`. Version: \`${input.version}\`. ` +
    `Root: \`${input.rootId}\`.`
  );
}

/** First prompt for the reconciler on one root. `storyId` limits the rewrite. */
export function outlineReconcilerSessionMessage(input: {
  outlineId: string;
  version: number;
  rootId: string;
  storyId?: string;
}): string {
  const message =
    `Reconcile ${input.outlineId} in the issue tracker. ` +
    `Read ${agentBodyPath("_issue-tracker-reconciler")} and follow it. ` +
    `Outline: \`${input.outlineId}\`. Version: \`${input.version}\`. ` +
    `Root: \`${input.rootId}\`.`;
  if (!input.storyId) return message;
  return `${message} Story: \`${input.storyId}\`.`;
}

/** First prompt for plan polish on the root a placement chain is refreshing. */
export function outlinePolishSessionMessage(input: {
  outlineId: string;
  rootId: string;
  from: number;
  version: number;
}): string {
  return (
    `Polish ${input.rootId} for ${input.outlineId} in the issue tracker. ` +
    `Read ${skillPath("issue-tracker-plan-polish")} and follow it. ` +
    `Outline: \`${input.outlineId}\`. From: \`${input.from}\`. ` +
    `Version: \`${input.version}\`. Root: \`${input.rootId}\`.`
  );
}

/** First prompt for checking an outline against submitted review threads. */
export function outlineCheckSessionMessage(input: {
  outlineId: string;
  reviewId: string;
  submissionId: string;
  storyId: string;
  threadIds: readonly string[];
}): string {
  return (
    `Check ${input.outlineId} against review feedback in the issue tracker. ` +
    `Read ${agentBodyPath("_issue-tracker-outline-check")} and follow it. ` +
    `Outline: \`${input.outlineId}\`. Review: \`${input.reviewId}\`. ` +
    `Submission: \`${input.submissionId}\`. Story: \`${input.storyId}\`. ` +
    `Threads: ${input.threadIds.map((id) => `\`${id}\``).join(", ")}.`
  );
}

/** Empty Planning tab on an outline. New planning session starts the run. */
export const OUTLINE_PLANNING_EMPTY_TITLE = "No planning session.";
export const OUTLINE_PLANNING_EMPTY_DETAIL =
  "No planner has been started on this outline. Start one to amend the saved version.";
