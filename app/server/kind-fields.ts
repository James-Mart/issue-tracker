import { CLEARABLE_KEYS, NULL_CLEARABLE_OBJECT_KEYS } from "./fields.js";
import { MERGE_POLICIES } from "./issue-constants.js";
import {
  TASK_STATUSES,
  RETRO_STATUSES,
  REVIEW_STATUSES,
  type IssueKind,
} from "./schemas.js";

export const MERGE_BASE_SET_ERROR =
  "mergeBase can only be set on a root-level Story, an Epic, or a work root";

export const MERGE_POLICY_SET_ERROR =
  "mergePolicy can only be set on a root-level Story, an Epic, or a work root";

/** Project-level root Story: no stack, and `partOf` is the Project. */
export function isProjectLevelRootStory(
  story: { stackedOn?: string },
  parentKind: IssueKind | undefined,
): boolean {
  return !story.stackedOn && parentKind === "project";
}

export const SOURCE_IDEA_SET_ERROR =
  "sourceIdea can only be set on an Epic or a root-level project Story";

/** Reject story sourceIdea sets on stacked or first-layer Epic Stories. */
export function assertStoryCanSetSourceIdea(
  story: { stackedOn?: string },
  parentKind: IssueKind,
): void {
  if (!isProjectLevelRootStory(story, parentKind)) {
    throw new Error(SOURCE_IDEA_SET_ERROR);
  }
}

export type FieldCoerce =
  | { type: "string"; storeAs?: string }
  | { type: "boolean" }
  | { type: "enum"; values: readonly string[] }
  | { type: "sourceOutline" }
  | { type: "array" }
  | { type: "labelCatalog" }
  | { type: "supportingDocs" }
  | { type: "runtime" }
  | { type: "secrets" }
  | { type: "inspirationApps" }
  | { type: "personas" }
  | { type: "description" }
  | { type: "needsAttention" }
  | { type: "commits" }
  | { type: "agentModelSlug" }
  | { type: "executionGate" }
  | { type: "clearOnly" }
  | { type: "intMin"; min: number };

export type SetFieldSpec = FieldCoerce;

/** Stored patch key for a set field (CLI name may alias a different key). */
export function setFieldStoreKey(field: string, spec: SetFieldSpec): string {
  return spec.type === "string" && spec.storeAs ? spec.storeAs : field;
}

export const PROJECT_SET_FIELDS = {
  title: { type: "string" },
  workspace: { type: "string" },
  setupCommand: { type: "string" },
  trunk: { type: "string" },
  mergePolicy: { type: "enum", values: MERGE_POLICIES },
  labels: { type: "labelCatalog" },
  supportingDocs: { type: "supportingDocs" },
  runtime: { type: "runtime" },
  secrets: { type: "secrets" },
  inspirationApps: { type: "inspirationApps" },
  personas: { type: "personas" },
  description: { type: "description" },
  maxImplementingRuns: { type: "intMin", min: 1 },
  autonomous: { type: "boolean" },
} as const satisfies Record<string, SetFieldSpec>;

export const EPIC_SET_FIELDS = {
  title: { type: "string" },
  needsAttention: { type: "needsAttention" },
  archived: { type: "boolean" },
  partOf: { type: "string" },
  blockedBy: { type: "array" },
  sourceIdea: { type: "string" },
  sourceOutline: { type: "sourceOutline" },
  mergeBase: { type: "string", storeAs: "mergeBaseOverride" },
  mergePolicy: { type: "enum", values: MERGE_POLICIES },
  labels: { type: "array" },
  retro: { type: "enum", values: RETRO_STATUSES },
  description: { type: "description" },
} as const satisfies Record<string, SetFieldSpec>;

export const IDEA_SET_FIELDS = {
  title: { type: "string" },
  archived: { type: "boolean" },
  decompositionGate: { type: "boolean" },
  executionGate: { type: "executionGate" },
  outOfBand: { type: "boolean" },
  mergeBase: { type: "string" },
  mergePolicy: { type: "enum", values: MERGE_POLICIES },
  codeApprovalRequired: { type: "boolean" },
  partOf: { type: "string" },
  stakeholder: { type: "agentModelSlug" },
  planQueuedAt: { type: "clearOnly" },
  labels: { type: "array" },
  description: { type: "description" },
} as const satisfies Record<string, SetFieldSpec>;

export const ROOT_SET_FIELDS = {
  needsAttention: { type: "needsAttention" },
  archived: { type: "boolean" },
  mergeBase: { type: "string", storeAs: "mergeBaseOverride" },
  mergePolicy: { type: "enum", values: MERGE_POLICIES },
} as const satisfies Record<string, SetFieldSpec>;

export const STORY_SET_FIELDS = {
  title: { type: "string" },
  needsAttention: { type: "needsAttention" },
  archived: { type: "boolean" },
  partOf: { type: "string" },
  branchName: { type: "string" },
  worktreePath: { type: "string" },
  worktreeSetupFailed: { type: "boolean" },
  stackedOn: { type: "string" },
  sourceIdea: { type: "string" },
  sourceOutline: { type: "sourceOutline" },
  coversOutlineVersion: { type: "intMin", min: 1 },
  locked: { type: "boolean" },
  mergeBase: { type: "string", storeAs: "mergeBaseOverride" },
  mergePolicy: { type: "enum", values: MERGE_POLICIES },
  prUrl: { type: "string" },
  merged: { type: "boolean" },
  review: { type: "enum", values: REVIEW_STATUSES },
  reviewedTasks: { type: "array" },
  needsRebase: { type: "string" },
  retro: { type: "enum", values: RETRO_STATUSES },
  labels: { type: "array" },
  description: { type: "description" },
} as const satisfies Record<string, SetFieldSpec>;

export const TASK_SET_FIELDS = {
  title: { type: "string" },
  assignee: { type: "string" },
  needsAttention: { type: "needsAttention" },
  archived: { type: "boolean" },
  partOf: { type: "string" },
  status: { type: "enum", values: TASK_STATUSES },
  commits: { type: "commits" },
  noDiff: { type: "boolean" },
  sourceIdea: { type: "string" },
  sourceOutline: { type: "sourceOutline" },
  coversOutlineVersion: { type: "intMin", min: 1 },
  description: { type: "description" },
} as const satisfies Record<string, SetFieldSpec>;

export const REVIEW_SET_FIELDS = {
  title: { type: "string" },
  archived: { type: "boolean" },
  worktreePath: { type: "string" },
  worktreeSetupFailed: { type: "boolean" },
} as const satisfies Record<string, SetFieldSpec>;

export const OUTLINE_SET_FIELDS = {
  title: { type: "string" },
  archived: { type: "boolean" },
  partOf: { type: "string" },
  sourceIdea: { type: "string" },
  executionGate: { type: "executionGate" },
  codeApprovalRequired: { type: "boolean" },
  outOfBand: { type: "boolean" },
  description: { type: "description" },
} as const satisfies Record<string, SetFieldSpec>;

export const KIND_SET_FIELDS = {
  project: PROJECT_SET_FIELDS,
  epic: EPIC_SET_FIELDS,
  idea: IDEA_SET_FIELDS,
  root: ROOT_SET_FIELDS,
  story: STORY_SET_FIELDS,
  task: TASK_SET_FIELDS,
  review: REVIEW_SET_FIELDS,
  outline: OUTLINE_SET_FIELDS,
} as const satisfies Record<IssueKind, Record<string, SetFieldSpec>>;

export type GetFieldSource = "stored" | "description" | "derived";

export type GetFieldSpec = {
  source: GetFieldSource;
  /** Stored key when the CLI field name differs from `issue.json`. */
  storeAs?: string;
};

const STORED = { source: "stored" } as const satisfies GetFieldSpec;
const DESCRIPTION = { source: "description" } as const satisfies GetFieldSpec;
const DERIVED = { source: "derived" } as const satisfies GetFieldSpec;

export const PROJECT_GET_FIELDS = {
  id: STORED,
  kind: STORED,
  title: STORED,
  workspace: STORED,
  setupCommand: STORED,
  trunk: STORED,
  mergePolicy: STORED,
  labels: STORED,
  supportingDocs: STORED,
  runtime: STORED,
  secrets: DERIVED,
  inspirationApps: STORED,
  personas: STORED,
  maxImplementingRuns: STORED,
  autonomous: STORED,
  order: STORED,
  createdAt: STORED,
  updatedAt: STORED,
  description: DESCRIPTION,
} as const satisfies Record<string, GetFieldSpec>;

export const EPIC_GET_FIELDS = {
  id: STORED,
  kind: STORED,
  title: STORED,
  partOf: STORED,
  needsAttention: STORED,
  attentionReason: STORED,
  archived: STORED,
  blockedBy: STORED,
  sourceIdea: STORED,
  sourceOutline: STORED,
  labels: STORED,
  retro: STORED,
  order: STORED,
  createdAt: STORED,
  updatedAt: STORED,
  description: DESCRIPTION,
  epicStatus: DERIVED,
  mergePolicy: DERIVED,
  mergeSettingsLock: DERIVED,
  blocked: DERIVED,
  planNotFinal: DERIVED,
  behind: DERIVED,
  workQueuedAt: STORED,
  workQueuePosition: STORED,
  workParkedAt: STORED,
  workResumeNote: STORED,
  releasedAt: STORED,
} as const satisfies Record<string, GetFieldSpec>;

export const IDEA_GET_FIELDS = {
  id: STORED,
  kind: STORED,
  title: STORED,
  partOf: STORED,
  archived: STORED,
  decompositionGate: STORED,
  executionGate: STORED,
  outOfBand: STORED,
  mergeBase: STORED,
  mergePolicy: STORED,
  codeApprovalRequired: STORED,
  stakeholder: STORED,
  planQueuedAt: STORED,
  labels: STORED,
  order: STORED,
  createdAt: STORED,
  updatedAt: STORED,
  description: DESCRIPTION,
  ideaStatus: DERIVED,
  planRoots: DERIVED,
  generatedOutlines: DERIVED,
} as const satisfies Record<string, GetFieldSpec>;

export const ROOT_GET_FIELDS = {
  id: STORED,
  kind: STORED,
  partOf: STORED,
  effort: STORED,
  needsAttention: STORED,
  attentionReason: STORED,
  archived: STORED,
  mergeBase: { source: "stored", storeAs: "mergeBaseOverride" },
  mergePolicy: DERIVED,
  mergeSettingsLock: DERIVED,
  merged: DERIVED,
  behind: DERIVED,
  releasedAt: STORED,
  workQueuedAt: STORED,
  workQueuePosition: STORED,
  workParkedAt: STORED,
  workResumeNote: STORED,
} as const satisfies Record<string, GetFieldSpec>;

export const STORY_GET_FIELDS = {
  id: STORED,
  kind: STORED,
  title: STORED,
  partOf: STORED,
  needsAttention: STORED,
  attentionReason: STORED,
  archived: STORED,
  branchName: STORED,
  worktreePath: STORED,
  worktreeSetupFailed: STORED,
  mergeBase: DERIVED,
  stackedOn: STORED,
  sourceIdea: STORED,
  sourceOutline: STORED,
  coversOutlineVersion: STORED,
  locked: STORED,
  prUrl: STORED,
  merged: STORED,
  mergedAt: STORED,
  review: STORED,
  reviewedTasks: STORED,
  needsRebase: STORED,
  retro: STORED,
  labels: STORED,
  order: STORED,
  createdAt: STORED,
  updatedAt: STORED,
  description: DESCRIPTION,
  storyStatus: DERIVED,
  reviewCurrent: DERIVED,
  mergePolicy: DERIVED,
  mergeSettingsLock: DERIVED,
  blocked: DERIVED,
  planNotFinal: DERIVED,
  behind: DERIVED,
  worktree: DERIVED,
  behindMergeBase: DERIVED,
  mergeBaseRef: DERIVED,
  reviewId: DERIVED,
  workQueuedAt: STORED,
  workQueuePosition: STORED,
  workParkedAt: STORED,
  workResumeNote: STORED,
  releasedAt: STORED,
} as const satisfies Record<string, GetFieldSpec>;

export const TASK_GET_FIELDS = {
  id: STORED,
  kind: STORED,
  title: STORED,
  partOf: STORED,
  assignee: STORED,
  needsAttention: STORED,
  attentionReason: STORED,
  archived: STORED,
  status: STORED,
  commits: STORED,
  noDiff: STORED,
  sourceIdea: STORED,
  sourceOutline: STORED,
  coversOutlineVersion: STORED,
  appended: STORED,
  order: STORED,
  createdAt: STORED,
  updatedAt: STORED,
  description: DESCRIPTION,
  blocked: DERIVED,
  behind: DERIVED,
  openLinkedThreadRoots: DERIVED,
} as const satisfies Record<string, GetFieldSpec>;

export const OUTLINE_GET_FIELDS = {
  id: STORED,
  kind: STORED,
  title: STORED,
  partOf: STORED,
  archived: STORED,
  version: { source: "stored", storeAs: "bodyVersion" },
  sourceIdea: STORED,
  executionGate: STORED,
  codeApprovalRequired: STORED,
  mergeBase: STORED,
  mergePolicy: STORED,
  outOfBand: STORED,
  concludedAt: STORED,
  readyToDecompose: DERIVED,
  reconciliationNeeded: DERIVED,
  placementLive: DERIVED,
  order: STORED,
  createdAt: STORED,
  updatedAt: STORED,
  description: DESCRIPTION,
} as const satisfies Record<string, GetFieldSpec>;

export const REVIEW_GET_FIELDS = {
  id: STORED,
  kind: STORED,
  title: STORED,
  partOf: STORED,
  story: STORED,
  pr: STORED,
  worktreePath: STORED,
  worktreeSetupFailed: STORED,
  archived: STORED,
  marks: STORED,
  submissions: STORED,
  order: STORED,
  createdAt: STORED,
  updatedAt: STORED,
  status: DERIVED,
} as const satisfies Record<string, GetFieldSpec>;

export const KIND_GET_FIELDS = {
  project: PROJECT_GET_FIELDS,
  epic: EPIC_GET_FIELDS,
  idea: IDEA_GET_FIELDS,
  root: ROOT_GET_FIELDS,
  story: STORY_GET_FIELDS,
  task: TASK_GET_FIELDS,
  review: REVIEW_GET_FIELDS,
  outline: OUTLINE_GET_FIELDS,
} as const satisfies Record<IssueKind, Record<string, GetFieldSpec>>;

const clearableSet = new Set<string>([
  ...CLEARABLE_KEYS,
  ...NULL_CLEARABLE_OBJECT_KEYS,
]);

export function isClearableSetField(field: string): boolean {
  return clearableSet.has(field);
}
