export const OUTLINE_SESSION_ROLES = [
  "planner",
  "decomposer",
  "reconcile",
  "reconciler",
  "polish",
  "check",
  "describer",
  "mockup-author",
] as const;

export type OutlineSessionRole = (typeof OUTLINE_SESSION_ROLES)[number];

const OUTLINE_SESSION_ROLE_LABELS: Record<OutlineSessionRole, string> = {
  planner: "Planner",
  decomposer: "Decomposer",
  reconcile: "Reconcile",
  reconciler: "Reconciler",
  polish: "Plan polish",
  check: "Outline check",
  describer: "Describer",
  "mockup-author": "Mockup author",
};

/** Picker name for an outline session's role. */
export function outlineSessionRoleLabel(role: OutlineSessionRole): string {
  return OUTLINE_SESSION_ROLE_LABELS[role];
}

/** Channels an outline offers. One live run is allowed across all of them. */
export const OUTLINE_CHANNELS = ["planning", "decomposition", "mockups"] as const;

export type OutlineChannel = (typeof OUTLINE_CHANNELS)[number];

export function isOutlineChannel(channel: string): channel is OutlineChannel {
  return (OUTLINE_CHANNELS as readonly string[]).includes(channel);
}

const OUTLINE_ROLE_CHANNELS = {
  planner: "planning",
  decomposer: "decomposition",
  reconcile: "decomposition",
  reconciler: "decomposition",
  polish: "decomposition",
  check: "decomposition",
  describer: "decomposition",
  "mockup-author": "mockups",
} as const satisfies Record<OutlineSessionRole, OutlineChannel>;

/** Channel an outline session of this role runs on. */
export function outlineChannelForRole(role: OutlineSessionRole): OutlineChannel {
  return OUTLINE_ROLE_CHANNELS[role];
}

/**
 * The other of the Planning and Decomposition tabs' channels. A live run on
 * `mockups` holds the same outline lock but is not paired with either tab.
 */
export function otherOutlineChannel(
  channel: "planning" | "decomposition",
): "planning" | "decomposition" {
  return channel === "planning" ? "decomposition" : "planning";
}
