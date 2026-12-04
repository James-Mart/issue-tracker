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
  branchUpstream,
  porcelainDirtyPaths,
  readListedWorktrees,
  revListAheadBehind,
  type ListedWorktree as GitListedWorktree,
} from "./git-read.js";
import { readAll } from "./issues.js";
import { requireProject } from "./require-project.js";
import {
  projectContaining,
  projectTrunk,
  projectWorkspace,
} from "./subtree.js";
import {
  deriveStoryUnpushedCommits,
  UnpushedWorkspaceCache,
} from "./unpushed-commits.js";

type Story = Extract<Issue, { kind: "story" }>;

type LockCache = Map<string, Promise<GitListedWorktree[]>>;

interface WorktreeDeriveBatch {
  issues: Issue[];
  byId: Map<string, Issue>;
  storiesById: Map<string, Story>;
  lockCache: LockCache;
  unpushedCache: UnpushedWorkspaceCache;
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

interface BranchDivergence {
  upstream?: string;
  ahead: number;
  behind: number;
}

async function branchDivergence(
  workspace: string,
  branchName: string,
  trunk: string,
): Promise<BranchDivergence> {
  const upstream = await branchUpstream(workspace, branchName);
  const base = upstream ?? trunk;
  const divergence = await revListAheadBehind(workspace, base, branchName);
  return {
    ...(upstream ? { upstream } : {}),
    ahead: divergence.ahead,
    behind: divergence.behind,
  };
}

const QUIET_DIVERGENCE: BranchDivergence = { ahead: 0, behind: 0 };

/** Derive one Story's worktree. Missing path or vanished directory is absent, not an error. */
export function deriveStoryWorktree(
  story: Story,
  issues: Issue[],
  byId: Map<string, Issue> = new Map(issues.map((issue) => [issue.id, issue])),
): Promise<ProjectStoryWorktree> {
  return deriveStoryWorktreeCached(story, {
    issues,
    byId,
    storiesById: storyById(issues),
    lockCache: new Map(),
    unpushedCache: new UnpushedWorkspaceCache(),
  });
}

async function deriveStoryWorktreeCached(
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
    gitCheckout && path && story.branchName
      ? branchDivergence(path, story.branchName, projectTrunk(story, batch.byId))
      : Promise.resolve(QUIET_DIVERGENCE),
    deriveStoryUnpushedCommits(story, batch.issues, {
      byId: batch.byId,
      storiesById: batch.storiesById,
      cache: batch.unpushedCache,
    }),
    setupRecord(story, projectId),
  ]);
  return {
    ...(path !== undefined ? { path } : {}),
    exists,
    uncommittedCount: dirtyPaths.length,
    unpushedCommitCount: unpushed.unpushedCommitCount,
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

/** One fresh read of every Story worktree in the project. Callers coalesce. */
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
    unpushedCache: new UnpushedWorkspaceCache(),
  };
  const stories: Story[] = [];
  for (const story of storiesById.values()) {
    if (projectContaining(story, byId) === projectId) stories.push(story);
  }
  const entries = await Promise.all(
    stories.map(async (story) => {
      const state = await deriveStoryWorktreeCached(story, batch);
      return [story.id, state] as const;
    }),
  );
  return { worktrees: Object.fromEntries(entries) };
}
