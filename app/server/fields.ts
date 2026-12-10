import {
  MERGE_POLICIES,
  type MergePolicy,
} from "./issue-constants.js";
import type { IssueFields, IssuePatch } from "./schemas.js";

/** Display token for an unset tree/detail chip (`mergeBase=(unset)`, `branch=(unset)`). */
export const CHIP_UNSET = "(unset)";

export const COMMON_MERGEABLE_KEYS = [
  "title",
  "needsAttention",
  "attentionReason",
  "archived",
  "partOf",
  "order",
] as const;

// Project mergeable meta keys (labels has a dedicated catalog editor).
export const PROJECT_FORM_FIELD_KEYS = [
  "workspace",
  "setupCommand",
  "trunk",
  "mergePolicy",
  "maxImplementingRuns",
  "autonomous",
] as const;

export const PROJECT_FIELD_KEYS = [
  ...PROJECT_FORM_FIELD_KEYS,
  "labels",
  "supportingDocs",
  "runtime",
  "inspirationApps",
  "personas",
] as const;

// Work root fields stamped at mint or written by the work queue and release.
export const ROOT_FIELD_KEYS = [
  "mergeBaseOverride",
  "mergePolicy",
  "workQueuedAt",
  "workQueuePosition",
  "workParkedAt",
  "workResumeNote",
  "releasedAt",
] as const;

// Story mergeable keys that are not imperative-only. Imperative-only keys
// (e.g. review) live in STORY_IMPERATIVE_ONLY_KEYS and are excluded.
export const STORY_FORM_FIELD_KEYS = [
  "branchName",
  "stackedOn",
  "prUrl",
  "merged",
] as const;

export const STORY_IMPERATIVE_ONLY_KEYS = [
  "worktreePath",
  "worktreeBlockedReason",
  "worktreeSetupFailed",
  "mergedAt",
  "startRequestedAt",
  "review",
  "reviewedTasks",
  "needsRebase",
  "retro",
  "labels",
  "coversOutlineVersion",
  "locked",
  "prDescription",
] as const;

export const STORY_FIELD_KEYS = [
  ...STORY_FORM_FIELD_KEYS,
  ...STORY_IMPERATIVE_ONLY_KEYS,
] as const;

// Optional story runtime state preserved by apply when already set on disk.
export const STORY_RUNTIME_OPTIONAL_KEYS = [
  "branchName",
  "worktreePath",
  "worktreeBlockedReason",
  "worktreeSetupFailed",
  "prUrl",
  "mergedAt",
  "startRequestedAt",
  "review",
  "reviewedTasks",
  "needsRebase",
  "retro",
  "labels",
  "coversOutlineVersion",
  "locked",
  "copiedFrom",
  "commitSyncCheck",
  "prDescription",
] as const;

// Task mergeable keys that are not imperative-only. Imperative-only keys
// (e.g. noDiff) live in TASK_IMPERATIVE_ONLY_KEYS and are excluded.
export const TASK_FORM_FIELD_KEYS = ["status", "commits"] as const;

export const TASK_IMPERATIVE_ONLY_KEYS = [
  "noDiff",
  "coversOutlineVersion",
  "judgment",
  "verificationDifficulty",
  "model",
] as const;

export const TASK_RUNTIME_OPTIONAL_KEYS = [
  "commits",
  "noDiff",
  "coversOutlineVersion",
  "appended",
  "manual",
  "judgment",
  "verificationDifficulty",
  "model",
] as const;

export const TASK_FIELD_KEYS = [
  ...TASK_FORM_FIELD_KEYS,
  ...TASK_IMPERATIVE_ONLY_KEYS,
] as const;

export type ProjectFormFieldKey = (typeof PROJECT_FORM_FIELD_KEYS)[number];
export type ProjectFieldKey = (typeof PROJECT_FIELD_KEYS)[number];
export type StoryFieldKey = (typeof STORY_FIELD_KEYS)[number];
export type StoryRuntimeOptionalKey = (typeof STORY_RUNTIME_OPTIONAL_KEYS)[number];

export const CLEARABLE_KEYS = [
  "branchName",
  "worktreePath",
  "worktreeBlockedReason",
  "stackedOn",
  "prUrl",
  "prDescription",
  "needsRebase",
  "workspace",
  "setupCommand",
  "review",
  "retro",
  "mergeBaseOverride",
  "mergePolicy",
  "workQueuedAt",
  "workParkedAt",
  "workResumeNote",
  "judgment",
  "verificationDifficulty",
  "model",
] as const;

export type ClearableKey = (typeof CLEARABLE_KEYS)[number];

// Object-valued mergeable keys cleared with `null` (or `{}`) → field absent.
export const NULL_CLEARABLE_OBJECT_KEYS = [
  "supportingDocs",
  "runtime",
] as const satisfies readonly (keyof IssueFields)[];

export type NullClearableObjectKey = (typeof NULL_CLEARABLE_OBJECT_KEYS)[number];

// Numeric mergeable keys cleared with `null` → field absent.
export const NULL_CLEARABLE_NUMBER_KEYS = [
  "workQueuePosition",
  "coversOutlineVersion",
] as const satisfies readonly (keyof IssueFields)[];

export type NullClearableNumberKey = (typeof NULL_CLEARABLE_NUMBER_KEYS)[number];

// Mergeable patch keys cleared when patched with `false` (absent-until-true booleans).
export const FALSE_CLEARS_KEYS = [
  "noDiff",
  "worktreeSetupFailed",
  "autonomous",
  "locked",
] as const satisfies readonly (keyof IssuePatch)[];

export type FalseClearsKey = (typeof FALSE_CLEARS_KEYS)[number];

// Mergeable patch keys that must not be cleared with null (unlike workspace).
export const NON_CLEARABLE_MERGEABLE_KEYS = ["mergePolicy"] as const satisfies readonly (keyof IssuePatch)[];

export type NonClearableMergeableKey = (typeof NON_CLEARABLE_MERGEABLE_KEYS)[number];

/** Operator-facing UI labels (sentence case). Never surface schema keys. */
export const FIELD_LABELS = {
  workspace: "Workspace",
  setupCommand: "Setup command",
  trunk: "Trunk",
  mergePolicy: "Merge policy",
  title: "Title",
  needsAttention: "Needs attention",
  attentionReason: "Attention reason",
  archived: "Archived",
  partOf: "Part of",
  order: "Order",
  branchName: "Branch",
  mergeBase: "Merge base",
  stackedOn: "Stacked on",
  prUrl: "Pull request",
  merged: "Merged",
  mergedAt: "Merged at",
  review: "Review",
  reviewedTasks: "Reviewed tasks",
  needsRebase: "Needs rebase",
  status: "Status",
  retro: "Retro",
  commitSha: "Commit",
  noDiff: "No diff",
  judgment: "Judgment",
  verificationDifficulty: "Verification difficulty",
  model: "Model",
  labels: "Labels",
  supportingDocs: "Supporting docs",
  runtime: "Runtime",
  inspirationApps: "Inspiration apps",
  personas: "Personas",
  stakeholder: "Stakeholder",
  decompositionGate: "Decomposition gate",
  executionGate: "Execution gate",
  outOfBand: "Implemented out of band",
  codeApprovalRequired: "Code approval required",
  coversOutlineVersion: "Covers outline version",
  locked: "Locked",
  maxImplementingRuns: "Max implementing runs",
  autonomous: "Autonomous",
  workQueuedAt: "Work queued",
  workQueuePosition: "Queue position",
  workParkedAt: "Parked",
  workResumeNote: "Resume note",
  planQueuedAt: "Plan queued",
  source: "Derived from",
  supersededBy: "Superseded by",
  copiedFrom: "Copied from",
} as const;

/** Select value for manual planning — unset on disk. */
export const MANUAL_STAKEHOLDER_VALUE = "__manual__";

export const MANUAL_STAKEHOLDER_LABEL = "The human drives";

export const MERGE_POLICY_LABELS = {
  merge: "Merge",
  manual: "Manual",
  "fast-forward": "Fast-forward",
} as const satisfies Record<MergePolicy, string>;

/** Danger order: manual(0) < merge(1) < fast-forward(2). */
export const MERGE_POLICY_RANK = {
  manual: 0,
  merge: 1,
  "fast-forward": 2,
} as const satisfies Record<MergePolicy, number>;

/** Stories under this policy wait for a human to land them. */
export function isHumanLandMergePolicy(policy: MergePolicy | undefined): boolean {
  return policy === "manual";
}

export const MERGE_POLICY_OPTIONS = MERGE_POLICIES.map((value) => ({
  value,
  label: MERGE_POLICY_LABELS[value],
}));

export const MERGEABLE_KEYS = [
  ...COMMON_MERGEABLE_KEYS,
  ...PROJECT_FIELD_KEYS,
  ...ROOT_FIELD_KEYS,
  ...STORY_FIELD_KEYS,
  ...TASK_FIELD_KEYS,
] as const satisfies readonly (keyof IssuePatch)[];
