import { existsSync } from "fs";
import { indexIssues, resolveMergeBase } from "../resolve-merge-base.js";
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
}

/** Per-request cache of read-only workspace checks shared across Stories in one Project. */
export class UnpushedWorkspaceCache {
  private readonly originCache = new Map<string, Promise<boolean>>();
  private readonly refCache = new Map<string, Promise<boolean>>();

  hasOrigin(workspace: string): Promise<boolean> {
    let pending = this.originCache.get(workspace);
    if (!pending) {
      pending = getOriginRemoteUrl(workspace).then((url) => url !== null);
      this.originCache.set(workspace, pending);
    }
    return pending;
  }

  refExists(workspace: string, ref: string): Promise<boolean> {
    const key = `${workspace}\0${ref}`;
    let pending = this.refCache.get(key);
    if (!pending) {
      pending = refExists(workspace, ref);
      this.refCache.set(key, pending);
    }
    return pending;
  }
}

export interface DeriveStoryUnpushedOptions {
  byId?: Map<string, Issue>;
  storiesById?: Map<string, Story>;
  cache?: UnpushedWorkspaceCache;
}

async function resolvePushedRefs(
  workspace: string,
  opts: {
    branchName: string;
    mergeBase?: string;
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

  const candidateList = [...candidates];
  const [existsFlags, upstreamRef] = await Promise.all([
    Promise.all(
      candidateList.map((ref) => cache.refExists(workspace, ref)),
    ),
    branchUpstreamRef(workspace, opts.branchName),
  ]);

  const pushed = candidateList.filter((_, index) => existsFlags[index]);
  if (upstreamRef && !pushed.includes(upstreamRef)) {
    pushed.push(upstreamRef);
  }
  return pushed;
}

/**
 * Derive one Story's unpushed commit count in its Project workspace from local
 * git refs only (never runs `git fetch`).
 */
export async function deriveStoryUnpushedCommits(
  story: Story,
  issues: Issue[],
  options: DeriveStoryUnpushedOptions = {},
): Promise<UnpushedCommitsResult> {
  if (story.merged || !story.branchName) {
    return { unpushedCommitCount: 0 };
  }

  const byId =
    options.byId ?? new Map(issues.map((issue) => [issue.id, issue]));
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

  const branchRef = `refs/heads/${story.branchName}`;
  if (!(await cache.refExists(workspace, branchRef))) {
    return { unpushedCommitCount: 0 };
  }

  const trunk = projectTrunk(story, byId);
  const mergeBase = resolveMergeBase(
    story,
    issues,
    options.storiesById,
    trunk,
    byId,
  );
  const pushedRefs = await resolvePushedRefs(
    workspace,
    { branchName: story.branchName, mergeBase, trunk },
    cache,
  );

  const revs =
    pushedRefs.length > 0 ? [branchRef, "--not", ...pushedRefs] : [branchRef];
  const unpushedCommitCount = await revListCount(workspace, revs);
  return { unpushedCommitCount };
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
