import { createHash } from "node:crypto";
import { cachedPromise } from "@/lib/cached-promise";
import { existsSync } from "fs";
import {
  indexIssues,
  resolveMergeBase,
  unmergedStackAncestors,
} from "../resolve-merge-base.js";
import type { DerivedState, Issue } from "../schemas.js";
import { derive } from "./derive.js";
import { IssueError, refuseConflict } from "./errors.js";
import { refuseSupersededWorkRoot } from "./superseded-work-root.js";
import {
  branchUpstreamRef,
  getOriginRemoteUrl,
  refSha,
  revListCount,
  revListShas,
} from "./git-read.js";
import { readAll } from "./issues.js";
import { projectTrunk, projectWorkspace } from "./subtree.js";

type Story = Extract<Issue, { kind: "story" }>;

export interface UnpushedCommitsResult {
  unpushedCommitCount: number;
  pushBlockedByStoryId?: string;
}

/** Per-request cache of read-only workspace checks shared across Stories in one Project. */
export class UnpushedWorkspaceCache {
  private readonly originCache = new Map<string, Promise<boolean>>();
  private readonly refShaCache = new Map<string, Promise<string | null>>();
  private readonly ownUnpushedCountCache = new Map<string, Promise<number>>();

  hasOrigin(workspace: string): Promise<boolean> {
    return cachedPromise(this.originCache, workspace, () =>
      getOriginRemoteUrl(workspace).then((url) => url !== null),
    );
  }

  refSha(workspace: string, ref: string): Promise<string | null> {
    return cachedPromise(this.refShaCache, `${workspace}\0${ref}`, () =>
      refSha(workspace, ref),
    );
  }

  refExists(workspace: string, ref: string): Promise<boolean> {
    return this.refSha(workspace, ref).then((sha) => sha !== null);
  }

  resolveOwnUnpushedCount(
    storyId: string,
    compute: () => Promise<number>,
  ): Promise<number> {
    return cachedPromise(this.ownUnpushedCountCache, storyId, compute);
  }
}

export interface DeriveStoryUnpushedOptions {
  byId?: Map<string, Issue>;
  storiesById?: Map<string, Story>;
  cache?: UnpushedWorkspaceCache;
  workspace?: string;
  mergeBase?: string;
}

interface UnpushedContext {
  issues: Issue[];
  byId: Map<string, Issue>;
  storiesById: Map<string, Story>;
  workspace: string;
  trunk: string;
  cache: UnpushedWorkspaceCache;
}

interface ResolvedRef {
  ref: string;
  sha: string;
}

interface ResolvedStoryWorkspace {
  byId: Map<string, Issue>;
  storiesById: Map<string, Story>;
  workspace: string;
  trunk: string;
  mergeBase?: string;
  cache: UnpushedWorkspaceCache;
}

type StoryRemoteRefsState =
  | { status: "no-workspace" }
  | { status: "no-origin" }
  | { status: "ready"; workspace: string; remoteRefs: ResolvedRef[] };

function resolveStoryWorkspace(
  story: Story,
  issues: Issue[],
  options: DeriveStoryUnpushedOptions,
): ResolvedStoryWorkspace | null {
  let { byId, storiesById } = options;
  if (!byId || !storiesById) {
    const indexed = indexIssues(issues);
    byId ??= indexed.byId;
    storiesById ??= indexed.storiesById;
  }
  const workspace = options.workspace ?? projectWorkspace(story, byId);
  // Derived worktree and review-commit reads treat an unset or missing
  // workspace as empty unpushed state rather than failing the read.
  if (!workspace || !existsSync(workspace)) {
    return null;
  }
  const trunk = projectTrunk(story, byId);
  const mergeBase =
    options.mergeBase ?? resolveMergeBase(story, issues, storiesById, trunk, byId);
  return {
    byId,
    storiesById,
    workspace,
    trunk,
    mergeBase,
    cache: options.cache ?? new UnpushedWorkspaceCache(),
  };
}

async function resolveRemoteRefs(
  workspace: string,
  opts: {
    branchName?: string;
    mergeBase?: string;
    trunk: string;
  },
  cache: UnpushedWorkspaceCache,
): Promise<ResolvedRef[]> {
  const candidates = new Set<string>([`refs/remotes/origin/${opts.trunk}`]);
  if (opts.branchName) {
    candidates.add(`refs/remotes/origin/${opts.branchName}`);
  }
  if (opts.mergeBase) {
    candidates.add(`refs/remotes/origin/${opts.mergeBase}`);
  }

  const candidateList = [...candidates];
  const [shas, upstreamRef] = await Promise.all([
    Promise.all(candidateList.map((ref) => cache.refSha(workspace, ref))),
    opts.branchName
      ? branchUpstreamRef(workspace, opts.branchName)
      : Promise.resolve(undefined),
  ]);

  const resolved: ResolvedRef[] = candidateList.flatMap((ref, index) => {
    const sha = shas[index];
    return sha ? [{ ref, sha }] : [];
  });
  if (upstreamRef && !resolved.some((entry) => entry.ref === upstreamRef)) {
    const upstreamSha = await cache.refSha(workspace, upstreamRef);
    if (upstreamSha) {
      resolved.push({ ref: upstreamRef, sha: upstreamSha });
    }
  }
  return resolved;
}

async function loadStoryRemoteRefs(
  story: Story,
  issues: Issue[],
  options: DeriveStoryUnpushedOptions,
): Promise<StoryRemoteRefsState> {
  const resolvedWorkspace = resolveStoryWorkspace(story, issues, options);
  if (!resolvedWorkspace) {
    return { status: "no-workspace" };
  }
  const { workspace, trunk, mergeBase, cache } = resolvedWorkspace;
  if (!(await cache.hasOrigin(workspace))) {
    return { status: "no-origin" };
  }
  const remoteRefs = await resolveRemoteRefs(
    workspace,
    { branchName: story.branchName, mergeBase, trunk },
    cache,
  );
  return { status: "ready", workspace, remoteRefs };
}

async function resolveExcludedRefs(
  workspace: string,
  opts: {
    branchName: string;
    mergeBase?: string;
    unmergedParentBranch?: string;
    trunk: string;
  },
  cache: UnpushedWorkspaceCache,
): Promise<string[]> {
  const parentRef = opts.unmergedParentBranch
    ? `refs/heads/${opts.unmergedParentBranch}`
    : undefined;
  const [remoteRefs, parentExists] = await Promise.all([
    resolveRemoteRefs(workspace, opts, cache),
    parentRef ? cache.refExists(workspace, parentRef) : Promise.resolve(false),
  ]);
  const excluded = remoteRefs.map((entry) => entry.ref);
  if (parentRef && parentExists && !excluded.includes(parentRef)) {
    excluded.push(parentRef);
  }
  return excluded;
}

async function computeOwnUnpushedCount(
  story: Story,
  context: UnpushedContext,
  precomputedMergeBase?: string,
): Promise<number> {
  if (story.merged || !story.branchName) {
    return 0;
  }

  const branchRef = `refs/heads/${story.branchName}`;
  if (!(await context.cache.refExists(context.workspace, branchRef))) {
    return 0;
  }

  const unmergedParentBranch = unmergedStackAncestors(
    story,
    context.storiesById,
  ).at(-1)?.branchName;
  const mergeBase =
    precomputedMergeBase ??
    resolveMergeBase(
      story,
      context.issues,
      context.storiesById,
      context.trunk,
      context.byId,
    );
  const excludedRefs = await resolveExcludedRefs(
    context.workspace,
    {
      branchName: story.branchName,
      mergeBase,
      unmergedParentBranch,
      trunk: context.trunk,
    },
    context.cache,
  );

  const revs =
    excludedRefs.length > 0
      ? [branchRef, "--not", ...excludedRefs]
      : [branchRef];
  return revListCount(context.workspace, revs);
}

function cachedOwnUnpushedCount(
  story: Story,
  context: UnpushedContext,
  precomputedMergeBase?: string,
): Promise<number> {
  return context.cache.resolveOwnUnpushedCount(story.id, () =>
    computeOwnUnpushedCount(story, context, precomputedMergeBase),
  );
}

async function findPushBlocker(
  ancestorsBottomUp: Story[],
  context: UnpushedContext,
): Promise<string | undefined> {
  const counts = await Promise.all(
    ancestorsBottomUp.map((ancestor) =>
      cachedOwnUnpushedCount(ancestor, context),
    ),
  );
  const blockerIndex = counts.findIndex((count) => count > 0);
  return blockerIndex === -1 ? undefined : ancestorsBottomUp[blockerIndex]?.id;
}

/** `unpushed-commits` refusal copy. Singular when `count` is 1. */
export function unpushedCommitsRefusalMessage(count: number): string {
  return count === 1 ? "1 unpushed commit" : `${count} unpushed commits`;
}

/**
 * Refuse a GitHub pull-request operation while `story`'s work root is
 * superseded or the Story has unpushed commits. Returns that derived map
 * so the caller can read `mergeBase` without deriving again.
 */
export async function refuseStoryRemotePrBlocked(
  story: Story,
  issues: Issue[],
  scope: {
    byId: Map<string, Issue>;
    storiesById: Map<string, Story>;
    workspace: string;
  },
): Promise<Record<string, DerivedState>> {
  const derivedById = derive(issues).byId;
  refuseSupersededWorkRoot(story.partOf, derivedById);
  const { unpushedCommitCount } = await deriveStoryUnpushedCommits(story, issues, {
    ...scope,
    cache: new UnpushedWorkspaceCache(),
  });
  if (unpushedCommitCount > 0) {
    refuseConflict(
      "unpushed-commits",
      unpushedCommitsRefusalMessage(unpushedCommitCount),
      { unpushedCommitCount },
    );
  }
  return derivedById;
}

/**
 * Derive one Story's unpushed commit count and ancestor push blocker in its
 * Project workspace from local git refs only (never runs `git fetch`).
 */
export async function deriveStoryUnpushedCommits(
  story: Story,
  issues: Issue[],
  options: DeriveStoryUnpushedOptions = {},
): Promise<UnpushedCommitsResult> {
  if (story.merged) {
    return { unpushedCommitCount: 0 };
  }

  const resolvedWorkspace = resolveStoryWorkspace(story, issues, options);
  if (!resolvedWorkspace) {
    return { unpushedCommitCount: 0 };
  }
  const { byId, storiesById, workspace, trunk, mergeBase, cache } = resolvedWorkspace;
  if (!(await cache.hasOrigin(workspace))) {
    return { unpushedCommitCount: 0 };
  }

  const context: UnpushedContext = {
    issues,
    byId,
    storiesById,
    workspace,
    trunk,
    cache,
  };

  const ancestors = unmergedStackAncestors(story, storiesById);
  const [unpushedCommitCount, pushBlockedByStoryId] = await Promise.all([
    cachedOwnUnpushedCount(story, context, mergeBase),
    findPushBlocker(ancestors, context),
  ]);

  return {
    unpushedCommitCount,
    ...(pushBlockedByStoryId ? { pushBlockedByStoryId } : {}),
  };
}

/** Shared seam for deriving one Story's unpushed commits by Story id. */
export async function deriveUnpushedCommits(
  storyId: string,
): Promise<UnpushedCommitsResult> {
  const { issues } = readAll();
  const { byId, storiesById } = indexIssues(issues);
  const story = storiesById.get(storyId);
  if (!story) {
    throw new IssueError("not_found", `story "${storyId}" does not exist`);
  }
  return deriveStoryUnpushedCommits(story, issues, { byId, storiesById });
}

/**
 * Subset of `shas` for `story` that are not reachable from any existing local
 * remote ref under the unpushed reachability rule (`origin/<branchName>`,
 * `<branchName>@{upstream}`, `origin/<mergeBase>`, `origin/<trunk>`).
 * Empty for merged Stories or repositories without `origin`. Reads local git
 * refs only (never runs `git fetch`).
 */
export async function deriveStoryUnpushedCommitShas(
  story: Story,
  issues: Issue[],
  shas: readonly string[],
  options: DeriveStoryUnpushedOptions = {},
): Promise<Set<string>> {
  if (story.merged || shas.length === 0) {
    return new Set();
  }

  const loaded = await loadStoryRemoteRefs(story, issues, options);
  if (loaded.status !== "ready") {
    return new Set();
  }
  if (loaded.remoteRefs.length === 0) {
    // With `origin` configured but no local remote-tracking refs to reach from,
    // every listed Story commit is unpushed under the reachability rule.
    return new Set(shas);
  }

  const unpushedFromGit = new Set(
    await revListShas(loaded.workspace, [
      ...shas,
      "--not",
      ...loaded.remoteRefs.map((entry) => entry.ref),
    ]),
  );
  return new Set(shas.filter((sha) => unpushedFromGit.has(sha)));
}

/**
 * Fingerprint of a Story's local remote-ref state used by `storyReviewCommitsEtag`
 * so pushing or updating local remote-tracking refs invalidates cached `304`
 * responses. Reads local git refs only (never runs `git fetch`).
 */
export async function storyRemoteRefsFingerprint(
  story: Story,
  issues: Issue[],
  options: DeriveStoryUnpushedOptions = {},
): Promise<string> {
  const loaded = await loadStoryRemoteRefs(story, issues, options);
  if (loaded.status !== "ready") {
    return loaded.status;
  }
  if (loaded.remoteRefs.length === 0) {
    return "origin-empty";
  }
  const raw = loaded.remoteRefs
    .map(({ ref, sha }) => `${ref}=${sha}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}
