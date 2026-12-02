import { conversationLabels } from "./effort-stage";

/** Search param that expands one stage run on the Effort page. */
export const STAGE_RUN_PARAM = "run";

export function readStageRunParam(params: URLSearchParams): string | undefined {
  const value = params.get(STAGE_RUN_PARAM);
  return value ? value : undefined;
}

/** Sets or clears the expanded run without dropping the other search params. */
export function writeStageRunParam(
  params: URLSearchParams,
  conversationId: string | undefined,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (conversationId) next.set(STAGE_RUN_PARAM, conversationId);
  else next.delete(STAGE_RUN_PARAM);
  return next;
}

export type StageRunStage = "outline" | "workRoot";

export function isStageRunStage(value: string): value is StageRunStage {
  return value === "outline" || value === "workRoot";
}

export type StageRunStatus = "live" | "done" | "failed";

export type StageRunRow = {
  conversationId: string;
  label: string;
  startedAt: string;
  status: StageRunStatus;
};

/**
 * Role labels the stage lists. Planner covers grill and auto-plan. Mockup
 * author is absent. A merged root lists no coordinator.
 */
const OUTLINE_RUN_ROLES = new Set(["Planner", "Describer", "Outline check"]);
const WORK_ROOT_RUN_ROLES = new Set([
  "Decomposer",
  "Reconcile",
  "Reconciler",
  "Plan polish",
  "Coordinator",
]);

export function isListedStageRun(
  stage: StageRunStage,
  role: string,
  rootMerged: boolean,
): boolean {
  if (stage === "outline") return OUTLINE_RUN_ROLES.has(role);
  if (role === "Coordinator" && rootMerged) return false;
  return WORK_ROOT_RUN_ROLES.has(role);
}

/** Live while a run is open, failed when the last turn failed, otherwise done. */
export function stageRunStatus(session: {
  live?: unknown;
  lastTurn?: { end: string };
}): StageRunStatus {
  if (session.live !== undefined) return "live";
  if (session.lastTurn?.end === "failed") return "failed";
  return "done";
}

/** Listed rows in session order, with the same names the conversation switcher uses. */
export function stageRunRows(
  stage: StageRunStage,
  sessions: readonly {
    id: string;
    role: string;
    createdAt: string;
    live?: unknown;
    lastTurn?: { end: string };
  }[],
  rootMerged: boolean,
): StageRunRow[] {
  const listed = sessions.filter((session) =>
    isListedStageRun(stage, session.role, rootMerged),
  );
  const labels = conversationLabels(
    listed.map((session) => ({ conversationId: session.id, role: session.role })),
  );
  return listed.map((session) => ({
    conversationId: session.id,
    label: labels.get(session.id)!,
    startedAt: session.createdAt,
    status: stageRunStatus(session),
  }));
}
