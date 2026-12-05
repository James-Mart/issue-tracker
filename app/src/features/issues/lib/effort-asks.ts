/** Ask kinds, most urgent first. */
export const EFFORT_ASK_KINDS = ["planner", "gate", "work", "review", "attention"] as const;
export type EffortAskKind = (typeof EFFORT_ASK_KINDS)[number];

/** One thing the Effort waits on the human for. `issueId` is where the action answers it. */
export type EffortAsk = {
  kind: EffortAskKind;
  label: string;
  action: string;
  issueId: string;
};

export type EffortActivity = "needsYou" | "running" | "idle";

export type EffortPulse = {
  activity: EffortActivity;
  /** Most urgent first. */
  asks: EffortAsk[];
  merged: boolean;
};

const ASK_TEXT: Record<EffortAskKind, { label: string; action: string }> = {
  planner: { label: "Answer planner question", action: "Answer" },
  gate: { label: "Approve execution gate", action: "Review" },
  work: { label: "Place outline work on the line", action: "Place work" },
  review: { label: "Review awaiting a verdict", action: "Review" },
  attention: { label: "Needs attention", action: "Open" },
};

/** An ask of `kind` for `issueId`. `label` replaces that kind's usual label. */
export function effortAsk(
  kind: EffortAskKind,
  issueId: string,
  label = ASK_TEXT[kind].label,
): EffortAsk {
  return { kind, label, action: ASK_TEXT[kind].action, issueId };
}

/** The shape gate's ask: a shape proposal on work root `rootId` waits for Approve. */
export function shapeGateAsk(rootId: string): EffortAsk {
  return { ...effortAsk("gate", rootId, "Approve work root shape"), action: "Review shape" };
}
