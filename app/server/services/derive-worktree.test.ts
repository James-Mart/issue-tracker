import { execFileSync, spawn, type ChildProcessByStdio } from "child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { Readable, Writable } from "stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORKTREE_ROOT } from "../worktree-constants.js";
import type { ProjectStoryWorktree } from "../schemas.js";
import { writeWorkRoot } from "./effort-store.test-helpers.js";
import type { GitSpawner } from "./git-read.js";

const AT = "2026-07-09T14:00:00.000Z";
const GIT = [
  "-c",
  "user.name=test",
  "-c",
  "user.email=test@example.com",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "protocol.file.allow=always",
];

let dir: string;
const trackedWorktrees: { workspace: string; path: string }[] = [];

function git(repo: string, args: string[]): string {
  return execFileSync("git", [...GIT, ...args], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
}

function initRepo(): string {
  const repo = mkdtempSync(join(dir, "repo-"));
  git(repo, ["init", "-b", "main"]);
  writeFileSync(join(repo, "README"), "seed\n");
  writeFileSync(join(repo, ".gitignore"), "*.ignored\n");
  git(repo, ["add", "README", ".gitignore"]);
  git(repo, ["commit", "-m", "initial"]);
  return repo;
}

function addOrigin(workspace: string): string {
  const remote = mkdtempSync(join(dir, "remote-"));
  git(remote, ["init", "--bare", "-b", "main"]);
  git(workspace, ["remote", "add", "origin", remote]);
  git(workspace, ["push", "-u", "origin", "main"]);
  return remote;
}

function addWorktree(workspace: string, branch: string): string {
  const path = join(dir, `wt-${branch}`);
  git(workspace, ["worktree", "add", "-b", branch, path]);
  trackedWorktrees.push({ workspace, path });
  return path;
}

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

const PROJECT_ID = "derive-wt-p";

function seedProject(extra: Record<string, unknown> = {}): void {
  writeIssue(PROJECT_ID, {
    kind: "project",
    title: "P",
    order: 0,
    createdAt: AT,
    updatedAt: AT,
    ...extra,
  });
  writeWorkRoot(dir, { id: "e", effort: PROJECT_ID + "-effort", project: PROJECT_ID });
}

function writeStory(id: string, extra: Record<string, unknown> = {}): void {
  writeIssue(id, {
    kind: "story",
    title: id,
    partOf: "e",
    createdAt: AT,
    updatedAt: AT,
    ...extra,
  });
}

async function loadWorktrees() {
  const mod = await import("./derive-worktree.js");
  return mod.loadProjectWorktrees(PROJECT_ID);
}

function recordGitLaunches(
  setSpawner: (spawner: GitSpawner | null) => void,
): string[][] {
  const launches: string[][] = [];
  setSpawner((command, args, options) => {
    launches.push(args);
    return spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: options.stdio ?? ["ignore", "pipe", "pipe"],
    }) as ChildProcessByStdio<Writable | null, Readable, Readable>;
  });
  return launches;
}

function worktreeOf(
  worktrees: Record<string, ProjectStoryWorktree>,
  id: string,
): ProjectStoryWorktree {
  const worktree = worktrees[id];
  if (!worktree) throw new Error(`expected worktrees[${id}]`);
  return worktree;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-derive-wt-"));
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);
});

afterEach(async () => {
  // `vi.resetModules()` gives each test its own git-facts instance; a static
  // import would reset a different one.
  const { resetGitFactsForTests } = await import("./git-facts.js");
  await resetGitFactsForTests();
  const { setGitSpawnerForTests } = await import("./git-read.js");
  setGitSpawnerForTests(null);
  for (const { workspace, path } of trackedWorktrees.splice(0)) {
    if (!existsSync(path)) continue;
    try {
      git(workspace, ["worktree", "remove", "--force", path]);
    } catch {
      rmSync(path, { recursive: true, force: true });
      try {
        git(workspace, ["worktree", "prune"]);
      } catch {
        // best-effort cleanup
      }
    }
  }
  rmSync(join(WORKTREE_ROOT, PROJECT_ID, ".setup-logs"), {
    recursive: true,
    force: true,
  });
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("derived worktree", () => {
  it("counts a tracked modification", async () => {
    const workspace = initRepo();
    const path = addWorktree(workspace, "feat-mod");
    writeFileSync(join(path, "README"), "changed\n");
    seedProject();
    writeStory("s", { branchName: "feat-mod", worktreePath: path });

    const worktree = worktreeOf((await loadWorktrees()).worktrees, "s");
    expect(worktree.uncommittedCount).toBe(1);
    expect(worktree.dirty).toBe(true);
    expect(worktree.dirtyPaths).toEqual(["README"]);
  });

  it("counts unpushed commits in the Project workspace", async () => {
    const workspace = initRepo();
    addOrigin(workspace);
    const path = addWorktree(workspace, "feat-unpushed");
    writeFileSync(join(path, "wip.txt"), "wip\n");
    git(path, ["add", "wip.txt"]);
    git(path, ["commit", "-m", "wip"]);
    seedProject({ workspace });
    writeStory("s", { branchName: "feat-unpushed", worktreePath: path });

    const worktree = worktreeOf((await loadWorktrees()).worktrees, "s");
    expect(worktree.unpushedCommitCount).toBe(1);
    expect(worktree.ahead).toBe(1);
    expect(worktree.behind).toBe(0);
    expect(worktree.dirty).toBe(false);
    expect(worktree.upstream).toBeUndefined();
  });

  it("launches no git on a repeat project worktree read inside the 5 s window with unchanged refs", async () => {
    const workspace = initRepo();
    addOrigin(workspace);
    const path = addWorktree(workspace, "feat-cached");
    writeFileSync(join(path, "wip.txt"), "wip\n");
    git(path, ["add", "wip.txt"]);
    git(path, ["commit", "-m", "wip"]);
    writeFileSync(join(path, "README"), "changed\n");
    seedProject({ workspace });
    writeStory("s", { branchName: "feat-cached", worktreePath: path });

    const first = worktreeOf((await loadWorktrees()).worktrees, "s");
    const { setGitSpawnerForTests } = await import("./git-read.js");
    const launches = recordGitLaunches(setGitSpawnerForTests);

    const second = worktreeOf((await loadWorktrees()).worktrees, "s");
    expect(second).toEqual(first);
    expect(second.dirtyPaths).toEqual(["README"]);
    expect(second.unpushedCommitCount).toBe(1);
    expect(launches).toEqual([]);
  });
});
