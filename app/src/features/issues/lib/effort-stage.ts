import {
  STAGE_IDS,
  type LifecycleStage,
  type StageId,
  type StageState,
} from "./effort-lifecycle";

export const STAGE_PARAM = "stage";

export const STAGE_LABELS: Record<StageId, string> = {
  idea: "Idea",
  outline: "Outline",
  workRoot: "Work root",
  codeReview: "Code review",
};

/** Retry and Resume continue the run's own conversation with this turn. */
export const CONTINUE_RUN_PROMPT = "Continue from where you stopped.";

function isStageId(value: string): value is StageId {
  return (STAGE_IDS as readonly string[]).includes(value);
}

function latestDone(stages: readonly LifecycleStage[]): StageId | undefined {
  for (let i = stages.length - 1; i >= 0; i--) {
    if (stages[i].state === "done") return stages[i].stage;
  }
  return undefined;
}

/**
 * The stage the page opens on without `?stage=`: the first failed, then the
 * first waiting, then the running stage, then the latest done. Idea otherwise.
 */
export function defaultStage(stages: readonly LifecycleStage[]): StageId {
  const first = (state: StageState) => stages.find((stage) => stage.state === state)?.stage;
  return first("failed") ?? first("waiting") ?? first("running") ?? latestDone(stages) ?? "idea";
}

/** `?stage=` when it names a stage, else the default stage. */
export function selectedStage(param: string | null, stages: readonly LifecycleStage[]): StageId {
  return param !== null && isStageId(param) ? param : defaultStage(stages);
}

export function writeStageParam(params: URLSearchParams, stage: StageId): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set(STAGE_PARAM, stage);
  return next;
}

/**
 * The phone bar's second line: the first other stage that failed, or else the
 * first other stage that is waiting, in tab order.
 */
export function otherStageNeedingYou(
  stages: readonly LifecycleStage[],
  selected: StageId,
): LifecycleStage | undefined {
  const others = stages.filter((stage) => stage.stage !== selected);
  return (
    others.find((stage) => stage.state === "failed") ??
    others.find((stage) => stage.state === "waiting")
  );
}

/**
 * Switcher names for a stage's conversations, in the order given. Planner
 * sessions are numbered; another role is numbered only when it repeats.
 */
export function conversationLabels(
  sessions: readonly { conversationId: string; role: string }[],
): Map<string, string> {
  const totals = new Map<string, number>();
  for (const { role } of sessions) totals.set(role, (totals.get(role) ?? 0) + 1);
  const seen = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const { conversationId, role } of sessions) {
    const n = (seen.get(role) ?? 0) + 1;
    seen.set(role, n);
    const numbered = role === "Planner" || totals.get(role)! > 1;
    labels.set(conversationId, numbered ? `${role} · session ${n}` : role);
  }
  return labels;
}
