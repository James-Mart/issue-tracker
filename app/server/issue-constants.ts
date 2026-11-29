export const KINDS = [
  "project",
  "epic",
  "idea",
  "root",
  "story",
  "task",
  "review",
  "outline",
] as const;
export type IssueKind = (typeof KINDS)[number];

export const MERGE_POLICIES = [
  "merge",
  "pull-request",
  "manual",
  "fast-forward",
] as const;
export type MergePolicy = (typeof MERGE_POLICIES)[number];

export const SUPPORTING_DOC_KEYS = [
  "vision",
  "codingStandards",
  "designSystem",
  "gateRubric",
  "verification",
] as const;
export type SupportingDocKey = (typeof SUPPORTING_DOC_KEYS)[number];

const SUPPORTING_DOC_KEY_SET = new Set<string>(SUPPORTING_DOC_KEYS);

export function isSupportingDocKey(value: string): value is SupportingDocKey {
  return SUPPORTING_DOC_KEY_SET.has(value);
}

export const RUNTIME_PHASE_KEYS = [
  "build",
  "start",
  "readiness",
  "seed",
  "redeploy",
  "baseUrl",
] as const;
export type RuntimePhaseKey = (typeof RUNTIME_PHASE_KEYS)[number];

/** Chip color for a Project catalog label (`#RRGGBB` only). */
export const LABEL_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

/** Allowed `partOf` parent kinds per child kind (empty = no parent). */
export const PARENT_KINDS: Record<IssueKind, readonly IssueKind[]> = {
  project: [],
  epic: ["project"],
  idea: ["project"],
  root: ["project"],
  story: ["project", "epic", "root"],
  task: ["story"],
  review: ["project"],
  outline: ["project"],
};

/** Env-style Project secret key. Values stay in the secret store. */
export const SECRET_KEY_RE = /^[A-Z_][A-Z0-9_]*$/;

/** Predefined Task title appended by `update-from-merge-base`. */
export const UPDATE_FROM_MERGE_BASE_TITLE = "Update from merge base";

export const CHILD_KIND: Record<IssueKind, IssueKind | null> = {
  project: "epic",
  epic: "story",
  idea: null,
  root: "story",
  story: "task",
  task: null,
  review: null,
  outline: null,
};
