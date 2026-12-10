import type { DecomposerSlot } from "@server/decomposer-slots";
import type { OutlineSessionRole } from "@server/schemas";
import type { ShapeGate } from "@server/schemas/work-root-proposal";
import { planningSessionTitle } from "./planning-launch";

const OUTLINE_PLANNING_GROK_MODEL = "cursor-grok-4.7";
const OUTLINE_PLANNING_OPUS_MODEL = "claude-opus-5-5-thinking-high";

/** Execution gate for one root. `on` waits for a human start; `off` queues the root at release. */
export type OutlineExecutionGate = "on" | "off";

/**
 * Execution gate from the Effort's stored settings, as release applies it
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

/**
 * Session title for a run on an Effort's outline. A decomposer in update mode
 * reads `Update`, and one in derive mode reads `Derive`.
 */
export function outlinePlanningSessionTitle(
  role: OutlineSessionRole,
  outlineTitle: string,
  decomposerMode?: "update" | "derive",
): string {
  if (role === "planner") return planningSessionTitle(outlineTitle);
  if (role === "reconcile" || role === "reconciler") return `Reconcile ${outlineTitle}`;
  if (role === "polish") return `Polish ${outlineTitle}`;
  if (role === "check") return `Check ${outlineTitle}`;
  if (role === "describer") return `Describe ${outlineTitle}`;
  if (role === "mockup-author") return `Mockups ${outlineTitle}`;
  if (decomposerMode === "update") return `Update ${outlineTitle}`;
  if (decomposerMode === "derive") return `Derive ${outlineTitle}`;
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

export function outlinePlacementSessionModel(
  session:
    | { role: "decomposer"; decomposerModel: string }
    | { role: "reconciler" | "polish"; stakeholder: string | undefined },
): string {
  if (session.role === "decomposer") return session.decomposerModel;
  return outlinePlanningSessionModel(session.stakeholder);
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

/** The Effort whose outline a decomposition-channel session reads. */
type OutlineSource = { effortId: string };

/**
 * First prompt for a decomposer shaping work root `rootId`, which its start
 * created, from one outline version, then filling it.
 * `previousRootId` names the merged Effort root a Redecompose follows.
 */
export function outlineDecomposerSessionMessage(
  input: OutlineSource & {
    version: number;
    rootId: string;
    shapeGate: ShapeGate;
    slot: DecomposerSlot;
    executionGate: OutlineExecutionGate;
    /** Saved version the new root covers through `version`. */
    from?: number;
    previousRootId?: string;
  },
): string {
  const from =
    input.from === undefined ? "" : ` From: \`${input.from}\`.`;
  const previousRoot =
    input.previousRootId === undefined
      ? ""
      : ` Previous root: \`${input.previousRootId}\`.`;
  return (
    `Mode: \`decompose\`. ` +
    `Effort: \`${input.effortId}\`. Version: \`${input.version}\`.` +
    `${from}${previousRoot} ` +
    `Root: \`${input.rootId}\`. Shape gate: \`${input.shapeGate}\`. ` +
    `Slot: \`${input.slot}\`. ` +
    `Execution gate: \`${input.executionGate}\`.`
  );
}

/**
 * First prompt for a decomposer shaping derived work root `rootId`, which
 * derive minted from `source`, then filling it. `version`, when present, is
 * the outline version its shaped Stories and their Tasks cover.
 */
export function outlineDeriveSessionMessage(
  input: OutlineSource & {
    rootId: string;
    source: string;
    version?: number;
    shapeGate: ShapeGate;
    slot: DecomposerSlot;
    executionGate: OutlineExecutionGate;
  },
): string {
  const version =
    input.version === undefined ? "" : ` Version: \`${input.version}\`.`;
  return (
    `Mode: \`derive\`. ` +
    `Effort: \`${input.effortId}\`.${version} ` +
    `Root: \`${input.rootId}\`. Source: \`${input.source}\`. ` +
    `Shape gate: \`${input.shapeGate}\`. ` +
    `Slot: \`${input.slot}\`. ` +
    `Execution gate: \`${input.executionGate}\`.`
  );
}

/**
 * First prompt for a decomposer placing new outline work on one existing
 * root, proposing the Stories it adds in `slot` with `shapeGate`.
 */
function outlineDecomposerUpdateSessionMessage(
  input: OutlineSource & {
    version: number;
    rootId: string;
    shapeGate: ShapeGate;
    slot: DecomposerSlot;
  },
): string {
  return (
    `Mode: \`update\`. ` +
    `Effort: \`${input.effortId}\`. Version: \`${input.version}\`. ` +
    `Root: \`${input.rootId}\`. Shape gate: \`${input.shapeGate}\`. ` +
    `Slot: \`${input.slot}\`.`
  );
}

/**
 * The fill turn Approve sends the decomposer whose shape proposal it applied.
 * `rootId` is the work root's id after Approve, which may have renamed it.
 * An Update's fill places the rest of the update; the placement chain then
 * reconciles, polishes, and releases.
 */
export function shapeApprovedFillMessage(rootId: string, mode: "decompose" | "update"): string {
  const fill =
    mode === "update"
      ? "Fill: add Tasks under those Stories, then finish the update."
      : "Fill: add Tasks under those Stories, then polish and release.";
  return (
    `The shape proposal is approved and its Stories are created. ` +
    `Root: \`${rootId}\`. ${fill}`
  );
}

/**
 * First prompt for the reconciler on one root. `storyId` limits the rewrite;
 * `taskIds` names Tasks it stamps with the version besides those it rewrites.
 */
function outlineReconcilerSessionMessage(
  input: OutlineSource & {
    version: number;
    rootId: string;
    storyId?: string;
    taskIds?: readonly string[];
  },
): string {
  let message =
    `Effort: \`${input.effortId}\`. Version: \`${input.version}\`. ` +
    `Root: \`${input.rootId}\`.`;
  if (input.storyId) message += ` Story: \`${input.storyId}\`.`;
  if (input.taskIds) {
    message += ` Tasks: ${input.taskIds.map((id) => `\`${id}\``).join(", ")}.`;
  }
  return message;
}

/**
 * First prompt for plan polish on the root a placement chain is refreshing.
 * Without `from`, part of the root covers no outline version.
 */
export function outlinePolishSessionMessage(
  input: OutlineSource & { rootId: string; from?: number; version: number },
): string {
  const from =
    input.from === undefined ? "" : `From: \`${input.from}\`. `;
  return (
    `Effort: \`${input.effortId}\`. ${from}` +
    `Version: \`${input.version}\`. Root: \`${input.rootId}\`.`
  );
}

/** One step of a per-root placement chain: Update's decomposer, the reconciler, or polish. */
export type OutlinePlacementStep =
  | {
      role: "decomposer";
      mode: "update";
      version: number;
      rootId: string;
      shapeGate: ShapeGate;
      slot: DecomposerSlot;
    }
  | {
      role: "reconciler";
      version: number;
      rootId: string;
      storyId?: string;
      taskIds?: readonly string[];
    }
  | { role: "polish"; version: number; rootId: string; from?: number };

/** First prompt for one placement-chain step on `source`. */
export function outlinePlacementStepMessage(
  source: OutlineSource,
  step: OutlinePlacementStep,
): string {
  if (step.role === "reconciler") {
    return outlineReconcilerSessionMessage({ ...source, ...step });
  }
  if (step.role === "polish") {
    return outlinePolishSessionMessage({ ...source, ...step });
  }
  return outlineDecomposerUpdateSessionMessage({ ...source, ...step });
}

/** First prompt for the describer writing an Effort's outline version 1 from its work roots. */
export function outlineDescriberSessionMessage(effortId: string): string {
  return `Effort: \`${effortId}\`.`;
}

/** Input for an outline check session: submitted review threads or synced Story commits. */
export type OutlineCheckSessionInput =
  | {
      kind: "review";
      reviewId: string;
      submissionId: string;
      storyId: string;
      threadIds: readonly string[];
    }
  | {
      kind: "commit-sync";
      storyId: string;
      commits: readonly string[];
      taskIds: readonly string[];
    };

/** First prompt for checking an Effort's outline against review threads or synced commits. */
export function outlineCheckSessionMessage(
  input: OutlineSource & OutlineCheckSessionInput,
): string {
  if (input.kind === "commit-sync") {
    return (
      `Effort: \`${input.effortId}\`. Story: \`${input.storyId}\`. ` +
      `Commits: ${input.commits.map((sha) => `\`${sha}\``).join(", ")}. ` +
      `Tasks: ${input.taskIds.map((id) => `\`${id}\``).join(", ")}.`
    );
  }
  return (
    `Effort: \`${input.effortId}\`. Review: \`${input.reviewId}\`. ` +
    `Submission: \`${input.submissionId}\`. Story: \`${input.storyId}\`. ` +
    `Threads: ${input.threadIds.map((id) => `\`${id}\``).join(", ")}.`
  );
}

/**
 * Turn for a commit-sync check's conversation after a later sync added
 * commits to the Story: names the commits that conversation has not seen.
 */
export function outlineRecheckMessage(input: {
  storyId: string;
  addedCommits: readonly string[];
}): string {
  return (
    `More commits were synced onto Story \`${input.storyId}\` while this check was open. ` +
    `Added commits: ${input.addedCommits.map((sha) => `\`${sha}\``).join(", ")}. ` +
    "Check the combined set of synced commits."
  );
}
