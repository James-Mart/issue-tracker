import type { RootState } from "../../src/features/issues/lib/effort-lifecycle.js";
import { PLACEMENT_ACTIONS } from "../../src/features/issues/lib/placement-actions.js";

/** The Effort's phase, as SPEC § Effort states draws it. */
export type EffortPhase =
  | "Captured"
  | "PlanQueued"
  | "Planning"
  | "Outlined"
  | "OutOfBand"
  | "Decomposing"
  | "Working"
  | "Behind"
  | "Placing"
  | "Merged";

/** What the human presses on the Effort page to take a step. */
export type LifecycleActionId =
  | "plan"
  | "decompose"
  | "redecompose"
  | "update"
  | "reconcile"
  | "polish"
  | "derive"
  | "queue"
  | "pause"
  | "resume";

/** `[*]` in a diagram: where a machine starts or ends. */
export const TERMINAL = "[*]";

export type Transition<S extends string> = {
  from: S | typeof TERMINAL;
  to: S | typeof TERMINAL;
  /** The diagram label: the event, the guard, or the button that takes the step. */
  on?: string;
  /** The tracker takes this step without the human; drawn `[auto]`. */
  auto?: true;
  /** Effort-page actions that take this step. A step without one is taken elsewhere. */
  actions?: readonly LifecycleActionId[];
};

export const EFFORT_TRANSITIONS: readonly Transition<EffortPhase>[] = [
  { from: TERMINAL, to: "Captured", on: "create" },
  {
    from: TERMINAL,
    to: "Working",
    on: "created from a PR link (root, Story, review, no outline)",
  },
  {
    from: "Captured",
    to: "PlanQueued",
    on: "autonomous Project with a stakeholder",
    auto: true,
  },
  { from: "PlanQueued", to: "Planning", on: "launcher starts the planner", auto: true },
  { from: "Captured", to: "Planning", on: "Plan…", actions: ["plan"] },
  { from: "Planning", to: "Captured", on: "planner cancelled before outline v1" },
  { from: "Planning", to: "Outlined", on: "conclude, decomposition gate on" },
  {
    from: "Planning",
    to: "Decomposing",
    on: "conclude, decomposition gate off",
    auto: true,
  },
  { from: "Planning", to: "OutOfBand", on: "conclude, out of band" },
  { from: "Outlined", to: "OutOfBand", on: "mark out of band" },
  { from: "OutOfBand", to: "Outlined", on: "bring back in band" },
  {
    from: "Outlined",
    to: "Decomposing",
    on: "Decompose… or Redecompose…",
    actions: ["decompose", "redecompose"],
  },
  { from: "Decomposing", to: "Outlined", on: "Discard (archives the decomposition's work root)" },
  {
    from: "Decomposing",
    to: "Working",
    on: "the decomposer's checks pass and the plan is final",
  },
  {
    from: "Working",
    to: "Working",
    on: "approved outline amendment, reviewed-Story reconciler, then the coordinator resumes",
    auto: true,
  },
  {
    from: "Working",
    to: "Behind",
    on: "a saved outline version is newer than the open root covers",
  },
  {
    from: "Behind",
    to: "Placing",
    on: "Update…, Reconcile only…, or Polish only…",
    actions: PLACEMENT_ACTIONS,
  },
  {
    from: "Placing",
    to: "Working",
    on: "polish finishes and the plan is final again",
    auto: true,
  },
  { from: "Placing", to: "Behind", on: "chain cancelled or failed" },
  { from: "Working", to: "Merged", on: "the open root merges" },
  {
    from: "Merged",
    to: "Outlined",
    on: "a newer outline version is saved (Redecompose offered)",
  },
  { from: "Working", to: "Outlined", on: "the open root is archived" },
  { from: "Behind", to: "Outlined", on: "the open root is archived" },
];

/** Diagram state id for each root state. */
export const ROOT_STATE_IDS: Record<RootState, string> = {
  shaping: "Shaping",
  "shape-ready": "ShapeReady",
  "plan-not-final": "Drafting",
  ready: "Ready",
  queued: "Queued",
  implementing: "Implementing",
  waiting: "Waiting",
  paused: "Paused",
  parked: "Parked",
  finished: "Finished",
  merged: "Merged",
};

export const ROOT_TRANSITIONS: readonly Transition<RootState>[] = [
  { from: TERMINAL, to: "shaping", on: "shaping starts" },
  { from: TERMINAL, to: "plan-not-final", on: "`apply` mints the root" },
  {
    from: TERMINAL,
    to: "finished",
    on: "created from a PR link (its Story is ready to land)",
  },
  { from: "shaping", to: "shape-ready", on: "proposal saved, shape gate on" },
  { from: "shape-ready", to: "shaping", on: "Approve (starts the fill)" },
  { from: "shaping", to: "plan-not-final", on: "shape or fill run ends before plan release" },
  { from: "plan-not-final", to: "shaping", on: "Retry (continues shaping)" },
  { from: "plan-not-final", to: "ready", on: "plan final, execution gate on" },
  { from: "plan-not-final", to: "queued", on: "plan final, execution gate off", auto: true },
  { from: "ready", to: "queued", on: "Queue", actions: ["queue"] },
  { from: "queued", to: "ready", on: "Dequeue (Cockpit)" },
  { from: "queued", to: "implementing", on: "launcher takes a slot", auto: true },
  { from: "implementing", to: "waiting", on: "no runnable Story remains", auto: true },
  { from: "waiting", to: "queued", on: "a stacked Story is started" },
  {
    from: "waiting",
    to: "ready",
    on: "a parent merges and a stacked Story becomes top",
    auto: true,
  },
  {
    from: "implementing",
    to: "paused",
    on: "Pause (cancels the coordinator's turn)",
    actions: ["pause"],
  },
  { from: "paused", to: "implementing", on: "Resume", actions: ["resume"] },
  { from: "paused", to: "parked", on: "Park (Cockpit)" },
  {
    from: "parked",
    to: "queued",
    on: "Resume (front of the queue, with a note)",
    actions: ["resume"],
  },
  { from: "implementing", to: "finished", on: "every unmerged Story is ready to land" },
  {
    from: "finished",
    to: "implementing",
    on: "a review submission adds Tasks, the coordinator resumes",
    auto: true,
  },
  { from: "finished", to: "merged", on: "every Story merged" },
  { from: "implementing", to: "merged", on: "every Story merged" },
  { from: "merged", to: TERMINAL },
];

/** Page actions on the steps out of `state`, in table order. */
export function actionsOutOf<S extends string>(
  transitions: readonly Transition<S>[],
  state: S,
): LifecycleActionId[] {
  return transitions
    .filter((transition) => transition.from === state)
    .flatMap((transition) => transition.actions ?? []);
}

/** The step's label as the diagram and the SPEC table print it. */
export function transitionLabel(transition: Transition<string>): string {
  return [transition.on, transition.auto ? "[auto]" : undefined].filter(Boolean).join(" ");
}

/** One `from --> to: label` line of a mermaid `stateDiagram-v2`, ids mapped by `idOf`. */
export function mermaidTransition<S extends string>(
  transition: Transition<S>,
  idOf: (state: S) => string,
): string {
  const id = (state: S | typeof TERMINAL) => (state === TERMINAL ? TERMINAL : idOf(state));
  const label = transitionLabel(transition);
  const edge = `${id(transition.from)} --> ${id(transition.to)}`;
  return label === "" ? edge : `${edge}: ${label}`;
}
