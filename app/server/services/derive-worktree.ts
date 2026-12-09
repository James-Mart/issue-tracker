import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { join } from "path";
import { indexIssues, storyById } from "../resolve-merge-base.js";
import type {
  DerivedWorktree,
  Issue,
  ProjectStoryWorktree,
  ProjectWorktreesResponse,
} from "../schemas.js";
import { setupLogPathFor } from "../worktree-constants.js";
import {
  freshGitFacts,
  gitFacts,
  RequestGitFacts,
  type BranchDivergence,
} from "./git-facts.js";
import {
  porcelainDirtyPaths,
  readListedWorktrees,
  type ListedWorktree as GitListedWorktree,
} from "./git-read.js";
import { readAll } from "./issues.js";
import { requireProject } from "./require-project.js";
import {
  projectContaining,
  projectTrunk,
  projectWorkspace,
} from "./subtree.js";
import { deriveStoryUnpushedCommits } from "./unpushed-commits.js";

type Story = Extract<Issue, { kind: "story" }>;

type LockCache = Map<string, Promise<GitListedWorktree[]>>;

interface WorktreeDeriveBatch {
  issues: Issue[];
  byId: Map<string, Issue>;
  storiesById: Map<string, Story>;
  lockCache: LockCache;
  requestFacts: RequestGitFacts;
}

async function pathIsLocked(
  story: Story,
  path: string | undefined,
  gitCheckout: boolean,
  batch: WorktreeDeriveBatch,
): Promise<boolean> {
  if (!path) return false;
  const workspace = projectWorkspace(story, batch.byId);
  const cwd =
    workspace && existsSync(join(workspace, ".git"))
      ? workspace
      : gitCheckout
        ? path
        : undefined;
  if (!cwd) return false;
  let pending = batch.lockCache.get(cwd);
  if (!pending) {
    pending = readListedWorktrees(cwd);
    batch.lockCache.set(cwd, pending);
  }
  const listed = await pending;
  return listed.some((item) => item.path === path && item.locked);
}

async function setupRecord(
  story: Story,
  projectId: string | undefined,
): Promise<Pick<DerivedWorktree, "setupFailed" | "setupLogPath" | "setupOutput">> {
  if (story.worktreeSetupFailed !== true) return {};
  const recorded: Pick<
    DerivedWorktree,
    "setupFailed" | "setupLogPath" | "setupOutput"
  > = { setupFailed: true };
  if (!projectId) return recorded;
  const logPath = setupLogPathFor(projectId, story.id);
  if (!existsSync(logPath)) return recorded;
  recorded.setupLogPath = logPath;
  recorded.setupOutput = await readFile(logPath, "utf8");
  return recorded;
}

/**
 * `branchName` against its upstream or trunk, read from the Project
 * workspace's refs, which the Story worktree shares. Quiet when the Project
 * has no workspace checkout to read them from.
 */
async function branchDivergence(
  story: Story,
  branchName: string,
  batch: WorktreeDeriveBatch,
): Promise<BranchDivergence> {
  const workspace = projectWorkspace(story, batch.byId);
  if (!workspace || !existsSync(join(workspace, ".git"))) {
    return QUIET_DIVERGENCE;
  }
  const facts = await batch.requestFacts.forWorkspace(workspace);
  return facts.branchDivergence(branchName, projectTrunk(story, batch.byId));
}

const QUIET_DIVERGENCE: BranchDivergence = { ahead: 0, behind: 0 };

/**
 * Derive one Story's worktree from git as it is now, never from the watched
 * cache. Missing path or vanished directory is absent, not an error.
 */
export function deriveStoryWorktree(
  story: Story,
  issues: Issue[],
  byId: Map<string, Issue> = new Map(issues.map((issue) => [issue.id, issue])),
): Promise<ProjectStoryWorktree> {
  return deriveStoryWorktreeInBatch(story, {
    issues,
    byId,
    storiesById: storyById(issues),
    lockCache: new Map(),
    requestFacts: new RequestGitFacts(freshGitFacts),
  });
}

async function deriveStoryWorktreeInBatch(
  story: Story,
  batch: WorktreeDeriveBatch,
): Promise<ProjectStoryWorktree> {
  const path = story.worktreePath;
  const exists = Boolean(path && existsSync(path));
  const gitCheckout = Boolean(path && exists && existsSync(join(path, ".git")));
  const projectId = projectContaining(story, batch.byId);
  const [dirtyPaths, locked, divergence, unpushed, setup] = await Promise.all([
    gitCheckout && path ? porcelainDirtyPaths(path) : Promise.resolve([]),
    pathIsLocked(story, path, gitCheckout, batch),
    gitCheckout && story.branchName
      ? branchDivergence(story, story.branchName, batch)
      : Promise.resolve(QUIET_DIVERGENCE),
    deriveStoryUnpushedCommits(story, batch.issues, {
      byId: batch.byId,
      storiesById: batch.storiesById,
      requestFacts: batch.requestFacts,
    }),
    setupRecord(story, projectId),
  ]);
  return {
    ...(path !== undefined ? { path } : {}),
    exists,
    uncommittedCount: dirtyPaths.length,
    ...unpushed,
    retained: exists && (story.merged || story.archived),
    locked,
    ...setup,
    ...(story.worktreeBlockedReason
      ? { blockedReason: story.worktreeBlockedReason }
      : {}),
    dirty: dirtyPaths.length > 0,
    dirtyPaths,
    ...(divergence.upstream ? { upstream: divergence.upstream } : {}),
    ahead: divergence.ahead,
    behind: divergence.behind,
  };
}

/**
 * One read of every Story worktree in the project. Upstream, ahead/behind and
 * unpushed counts come from each workspace's watched git facts. Callers
 * coalesce.
 */
export async function loadProjectWorktrees(
  projectId: string,
): Promise<ProjectWorktreesResponse> {
  requireProject(projectId);
  const { issues } = readAll();
  const { byId, storiesById } = indexIssues(issues);
  const batch: WorktreeDeriveBatch = {
    issues,
    byId,
    storiesById,
    lockCache: new Map(),
    requestFacts: new RequestGitFacts(gitFacts),
  };
  const stories: Story[] = [];
  for (const story of storiesById.values()) {
    if (projectContaining(story, byId) === projectId) stories.push(story);
  }
  const entries = await Promise.all(
    stories.map(async (story) => {
      const state = await deriveStoryWorktreeInBatch(story, batch);
      return [story.id, state] as const;
    }),
  );
  return { worktrees: Object.fromEntries(entries) };
}
