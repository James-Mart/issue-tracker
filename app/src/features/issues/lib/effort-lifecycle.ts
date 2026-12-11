import type { EffortActivity, EffortAsk, EffortPulse } from "./effort-asks";
import type { OutlineCheckBlock } from "./outline-check-blocked";

export type { OutlineCheckBlock };

/** The Effort page's stages, in tab order. */
export const STAGE_IDS = ["idea", "outline", "workRoot"] as const;
export type StageId = (typeof STAGE_IDS)[number];

/** Stage states. When a stage matches several, the earliest here wins. */
export const STAGE_STATES = [
  "failed",
  "waiting",
  "running",
  "paused",
  "done",
  "skipped",
  "empty",
] as const;
export type StageState = (typeof STAGE_STATES)[number];

export type RootState =
  | "shaping"
  | "shape-ready"
  | "plan-not-final"
  | "ready"
  | "queued"
  | "implementing"
  | "waiting"
  | "paused"
  | "parked"
  | "finished"
  | "merged";

export type LifecycleDialog =
  | "plan"
  | "decompose"
  | "redecompose"
  | "update"
  | "reconcile"
  | "polish"
  | "derive";

export type LifecycleAction = {
  label: string;
  tone: "primary" | "warn" | "quiet";
  destination:
    | { kind: "dialog"; dialog: LifecycleDialog }
    /** `focusComposer` opens it ready to type, as Refine does. */
    | { kind: "slide-over"; sessionId: string; focusComposer?: true }
    /** Opens the shape gate on work root `issueId`'s proposal. */
    | { kind: "shape-gate"; issueId: string }
    /** Acts at once. A Retry or Resume continues the run `sessionId` names. */
    | { kind: "immediate"; effect: "continue-run"; sessionId: string }
    /** Discards work root `issueId`'s shape proposals. */
    | { kind: "immediate"; effect: "discard-proposals"; issueId: string }
    /** Retries or dismisses Story `storyId`'s failed commit-sync outline check. */
    | {
        kind: "immediate";
        effect: "retry-outline-check" | "dismiss-outline-check";
        storyId: string;
      }
    | {
        kind: "immediate";
        effect: Exclude<
          LifecycleImmediateEffect,
          "discard-proposals" | "retry-outline-check" | "dismiss-outline-check"
        >;
      };
  /** Present while the server would refuse this action; the control is disabled with it. */
  disabled?: OutlineCheckBlock;
};

export type LifecycleImmediateEffect =
  | "write-outline-from-code"
  | "queue-root"
  | "pause-root"
  | "resume-root"
  | "discard-proposals"
  | "retry-outline-check"
  | "dismiss-outline-check";

export function isOutlineCheckRecoveryAction(action: LifecycleAction): boolean {
  return (
    action.destination.kind === "immediate" &&
    (action.destination.effect === "retry-outline-check" ||
      action.destination.effect === "dismiss-outline-check")
  );
}

export function isDismissOutlineCheckAction(action: LifecycleAction): boolean {
  return (
    action.destination.kind === "immediate" &&
    action.destination.effect === "dismiss-outline-check"
  );
}

/**
 * One thing only the human can move on a stage. `answer` is an agent waiting
 * for the human's answer, `step` is the lifecycle's next step, and `flag` is a
 * `needsAttention` flag, which carries its reason instead of an action.
 */
export type LifecycleWait = {
  stage: Exclude<StageId, "idea">;
  kind: "answer" | "step" | "flag";
  issueId: string;
  action?: LifecycleAction;
  reason?: string;
};

/** Settings-dialog fields whose change can no longer take effect. */
export type LifecycleSettingsField =
  | "Stakeholder"
  | "Planner model"
  | "Target branch"
  | "Merge policy";

export type LifecycleFailedOutlineCheck = {
  storyId: string;
  storyTitle: string;
};

export type LifecycleStage = {
  stage: StageId;
  state: StageState;
  reason?: string;
  /** Present on the Outline stage when a Story's failed commit-sync check failed the stage. */
  failedOutlineCheck?: LifecycleFailedOutlineCheck;
  actions: LifecycleAction[];
  /** Present while the work of the action that reads these settings is under way. */
  settings?: {
    dialog: "plan" | "decompose" | "update";
    disabled: LifecycleSettingsField[];
  };
  /** Every conversation the stage owns, archived ones included, oldest first. */
  sessions: Array<{ conversationId: string; role: string; archived: boolean }>;
  /** The owned live run that started most recently. */
  running?: { role: string; activity: string; startedAt: string };
};

export type LandedRoot = { mergedAt: string; pr?: string; mergeCommit?: string };

export type LifecycleRoot = {
  id: string;
  state: RootState;
  behind: boolean;
  landed?: LandedRoot;
  /** The work root this one was derived from, when it is a derived work root. */
  source?: string;
  /** What this derived work root leaves out of its source's change, when it has one. */
  leftOut?: string;
  /**
   * The open root's finished unmerged Stories, the change Derive work root…
   * reshapes. Present, with Derive work root… among `actions`, when it has one.
   */
  reshaped?: Array<{ id: string; title: string }>;
  actions: LifecycleAction[];
};

export type LifecycleSupersededRoot = {
  id: string;
};

export type LifecycleArchivedRoot = {
  id: string;
  source?: string;
  /** Present when unarchiving this derived work root would be refused, naming why. */
  unarchiveRefusal?: string;
};

export type EffortLifecycle = {
  stages: LifecycleStage[];
  /** The active work root, or the latest merged one when none is active. */
  root?: LifecycleRoot;
  /** Unarchived, unmerged work roots superseded by an unarchived derived work root, newest to oldest. */
  superseded: LifecycleSupersededRoot[];
  /** Merged unarchived roots not in the first slot (`root`), newest first. */
  history: Array<{ id: string } & LandedRoot>;
  /** Archived work roots of the Effort, newest first. */
  archived: LifecycleArchivedRoot[];
  /** At most one per stage. */
  waits: LifecycleWait[];
  /** Every ask, most urgent kind first. */
  asks: EffortAsk[];
  activity: EffortActivity;
  merged: boolean;
};

/** The Cockpit pulse carried on a lifecycle. */
export function pulseOf(
  lifecycle: Pick<EffortLifecycle, "activity" | "asks" | "merged">,
): EffortPulse {
  const { activity, asks, merged } = lifecycle;
  return { activity, asks, merged };
}
