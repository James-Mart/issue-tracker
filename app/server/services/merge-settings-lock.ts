import { MERGE_POLICIES, type MergePolicy } from "../issue-constants.js";
import { MERGE_BASE_SET_ERROR, MERGE_POLICY_SET_ERROR } from "../kind-fields.js";
import { bySequence } from "../order.js";
import { resolveMergeBase } from "../resolve-merge-base.js";
import type { Issue, IssuePatch, MergeSettingsLock } from "../schemas.js";
import { IssueError } from "./errors.js";
import { projectTrunk } from "./subtree.js";
import { isWorkRootKind } from "../kind.js";

type Story = Extract<Issue, { kind: "story" }>;

export type RootMergeSettingsMode = "human" | "system-revert";

export type RootMergeSettingsInput = {
  mergeBase?: string | null;
  mergePolicy?: MergePolicy | "inherit";
};

/** Attention reconcile stores when GitHub closed a pull request without merging. */
export function closedPullRequestAttentionReason(url: string): string {
  return `Closed pull request ${url}`;
}

function isMergePolicy(value: string): value is MergePolicy {
  return (MERGE_POLICIES as readonly string[]).includes(value);
}

function storyHasOpenPullRequest(story: Story): boolean {
  if (!story.prUrl || story.merged) return false;
  const closed =
    story.needsAttention &&
    story.attentionReason === closedPullRequestAttentionReason(story.prUrl);
  return !closed;
}

function mergedReason(
  story: Story,
  issues: readonly Issue[],
  byId: ReadonlyMap<string, Issue>,
): string {
  const base = resolveMergeBase(story, issues, undefined, projectTrunk(story, byId), byId);
  if (!base) return "already merged";
  return `Locked while Story ${story.id} has already merged into ${base}.`;
}

function storyLockReason(
  story: Story,
  issues: readonly Issue[],
  byId: ReadonlyMap<string, Issue>,
): string | undefined {
  if (story.merged) return mergedReason(story, issues, byId);
  if (storyHasOpenPullRequest(story)) {
    return `Locked while Story ${story.id} has an open pull request. Close it to change the base.`;
  }
  return undefined;
}

/**
 * Lock for a work root. Other issues return `undefined` so their payloads
 * omit the field. `containedStories` is the root's Stories when the caller
 * already grouped them.
 */
export function mergeSettingsLockFor(
  issue: Issue,
  issues: readonly Issue[],
  byId: ReadonlyMap<string, Issue> = new Map(issues.map((item) => [item.id, item])),
  containedStories?: readonly Story[],
): MergeSettingsLock | undefined {
  if (!isWorkRootKind(issue)) return undefined;
  const children = (
    containedStories ??
    issues.filter((item): item is Story => item.kind === "story" && item.partOf === issue.id)
  ).slice().sort(bySequence);
  for (const child of children) {
    const reason = storyLockReason(child, issues, byId);
    if (reason) return { locked: true, reason };
  }
  return { locked: false };
}

function eligibilityError(patch: IssuePatch): string {
  return "mergeBaseOverride" in patch ? MERGE_BASE_SET_ERROR : MERGE_POLICY_SET_ERROR;
}

/** Map stored merge-settings keys onto the operation input. */
export function rootMergeSettingsFromStoredPatch(patch: IssuePatch): RootMergeSettingsInput {
  const settings: RootMergeSettingsInput = {};
  if ("mergeBaseOverride" in patch) {
    const value = patch.mergeBaseOverride;
    settings.mergeBase = typeof value === "string" ? value : null;
  }
  if ("mergePolicy" in patch) {
    const value = patch.mergePolicy;
    if (value == null || value === "inherit") {
      settings.mergePolicy = "inherit";
    } else if (isMergePolicy(value)) {
      settings.mergePolicy = value;
    } else {
      throw new IssueError("validation", `invalid mergePolicy: ${value}`);
    }
  }
  return settings;
}

/** Map the operation input onto stored `mergeBaseOverride` / `mergePolicy` keys. */
export function rootMergeSettingsPatch(settings: RootMergeSettingsInput): IssuePatch {
  const patch: IssuePatch = {};
  if (settings.mergeBase !== undefined) {
    const value = settings.mergeBase;
    patch.mergeBaseOverride = value === null || value.trim() === "" ? null : value;
  }
  if (settings.mergePolicy !== undefined) {
    patch.mergePolicy = settings.mergePolicy === "inherit" ? null : settings.mergePolicy;
  }
  return patch;
}

export function withoutMergeSettings(patch: IssuePatch): IssuePatch {
  const rest = { ...patch };
  delete rest.mergeBaseOverride;
  delete rest.mergePolicy;
  return rest;
}

/**
 * Normalize a root merge-settings patch and refuse ineligible or locked writes.
 * Other patches are returned unchanged.
 */
export function guardRootMergeSettingsPatch(
  existing: Issue,
  patch: IssuePatch,
  issues: Issue[],
  mode: RootMergeSettingsMode,
  byId: Map<string, Issue>,
): IssuePatch {
  if (!("mergeBaseOverride" in patch) && !("mergePolicy" in patch)) return patch;
  if (existing.kind === "story") {
    throw new IssueError("validation", eligibilityError(patch));
  }
  if (!isWorkRootKind(existing)) return patch;

  const normalized = {
    ...withoutMergeSettings(patch),
    ...rootMergeSettingsPatch(rootMergeSettingsFromStoredPatch(patch)),
  };
  if (mode === "system-revert") return normalized;
  const lock = mergeSettingsLockFor(existing, issues, byId);
  if (lock?.locked) throw new IssueError("merge-settings-locked", lock.reason);
  return normalized;
}
