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
