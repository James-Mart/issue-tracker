import { cachedPromise } from "@/lib/cached-promise";
import { existsSync } from "fs";
import {
  indexIssues,
  resolveMergeBase,
  unmergedStackAncestors,
} from "../resolve-merge-base.js";
import type { Issue } from "../schemas.js";
import { IssueError } from "./errors.js";
import {
  branchUpstreamRef,
  getOriginRemoteUrl,
  refExists,
  revListCount,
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
  private readonly refCache = new Map<string, Promise<boolean>>();
  private readonly ownUnpushedCountCache = new Map<string, Promise<number>>();

  hasOrigin(workspace: string): Promise<boolean> {
    return cachedPromise(this.originCache, workspace, () =>
      getOriginRemoteUrl(workspace).then((url) => url !== null),
    );
  }

  refExists(workspace: string, ref: string): Promise<boolean> {
    return cachedPromise(this.refCache, `${workspace}\0${ref}`, () =>
      refExists(workspace, ref),
    );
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
}

interface UnpushedContext {
  issues: Issue[];
  byId: Map<string, Issue>;
  storiesById: Map<string, Story>;
  workspace: string;
  trunk: string;
  cache: UnpushedWorkspaceCache;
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
  const candidates = new Set<string>([
    `refs/remotes/origin/${opts.branchName}`,
    `refs/remotes/origin/${opts.trunk}`,
  ]);
  if (opts.mergeBase) {
    candidates.add(`refs/remotes/origin/${opts.mergeBase}`);
  }
  if (opts.unmergedParentBranch) {
    candidates.add(`refs/heads/${opts.unmergedParentBranch}`);
  }

  const candidateList = [...candidates];
  const [existsFlags, upstreamRef] = await Promise.all([
    Promise.all(
      candidateList.map((ref) => cache.refExists(workspace, ref)),
    ),
    branchUpstreamRef(workspace, opts.branchName),
  ]);

  const excluded = candidateList.filter((_, index) => existsFlags[index]);
  if (upstreamRef && !excluded.includes(upstreamRef)) {
    excluded.push(upstreamRef);
  }
  return excluded;
}

async function computeOwnUnpushedCount(
  story: Story,
  context: UnpushedContext,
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
  const mergeBase = resolveMergeBase(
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
): Promise<number> {
  return context.cache.resolveOwnUnpushedCount(story.id, () =>
    computeOwnUnpushedCount(story, context),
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

  let { byId, storiesById } = options;
  if (!byId || !storiesById) {
    const indexed = indexIssues(issues);
    byId ??= indexed.byId;
    storiesById ??= indexed.storiesById;
  }
  const workspace = projectWorkspace(story, byId);
  // Derived worktree state treats an unset or missing workspace as 0 rather
  // than failing the Project's worktree read.
  if (!workspace || !existsSync(workspace)) {
    return { unpushedCommitCount: 0 };
  }

  const cache = options.cache ?? new UnpushedWorkspaceCache();
  if (!(await cache.hasOrigin(workspace))) {
    return { unpushedCommitCount: 0 };
  }

  const trunk = projectTrunk(story, byId);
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
    cachedOwnUnpushedCount(story, context),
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
