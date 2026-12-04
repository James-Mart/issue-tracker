import { execFileSync } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, expect } from "vitest";
import { runIssueCli } from "./cli-program.js";
import {
  conversationsRoot,
  dir,
  env,
  nextAt,
  useCliTestFixtures,
  writeIssue,
  writeRoot,
} from "./cli.test-helpers.js";
import { refreshStorePathsFromEnv } from "./server/config.js";
import { resetConversationMetaIndexForTests } from "./server/services/conversation-meta-index.js";
import {
  removeTrackedWorktrees,
  trackWorktree,
} from "./server/worktree-test-cleanup.js";

export { removeTrackedWorktrees, trackWorktree };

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

export function git(repo: string, args: string[]): string {
  return execFileSync("git", [...GIT, ...args], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
}

export function initBareRemote(): string {
  const remote = mkdtempSync(join(dir, "remote-"));
  git(remote, ["init", "--bare", "-b", "main"]);
  return remote;
}

export function initRepo(opts?: { gitignore?: string }): string {
  const repo = mkdtempSync(join(tmpdir(), "issue-wt-repo-"));
  git(repo, ["init", "-b", "main"]);
  writeFileSync(join(repo, "README"), "seed\n");
  if (opts?.gitignore) {
    writeFileSync(join(repo, ".gitignore"), opts.gitignore);
    git(repo, ["add", "README", ".gitignore"]);
  } else {
    git(repo, ["add", "README"]);
  }
  git(repo, ["commit", "-m", "initial"]);
  return repo;
}

export function addSubmodule(
  workspace: string,
  mountPath: string,
): { subRepo: string; subPath: string } {
  const subRepo = mkdtempSync(join(tmpdir(), "issue-wt-sub-"));
  git(subRepo, ["init", "-b", "main"]);
  writeFileSync(join(subRepo, "bar.txt"), "sub\n");
  git(subRepo, ["add", "bar.txt"]);
  git(subRepo, ["commit", "-m", "sub init"]);
  git(workspace, ["submodule", "add", subRepo, mountPath]);
  git(workspace, ["commit", "-m", "add submodule"]);
  return { subRepo, subPath: join(workspace, mountPath) };
}

export function initSubmoduleInWorktree(
  worktreePath: string,
  mountPath: string,
): string {
  git(worktreePath, ["submodule", "update", "--init"]);
  return join(worktreePath, mountPath);
}

export function seedImplementingSession(
  convId: string,
  storyId: string,
  projectId: string,
  opts?: { live?: boolean },
): void {
  const convDir = join(conversationsRoot(), convId);
  mkdirSync(convDir, { recursive: true });
  const now = nextAt();
  writeFileSync(
    join(convDir, "meta.json"),
    JSON.stringify({
      id: convId,
      title: "Implement",
      projectId,
      model: "auto",
      issueId: storyId,
      channel: "implementing",
      createdAt: now,
      updatedAt: now,
    }),
  );
  if (opts?.live) {
    writeFileSync(
      join(convDir, "run-live.json"),
      `${JSON.stringify({ pid: process.pid })}\n`,
    );
  }
  resetConversationMetaIndexForTests();
}

export function writeStory(id: string, extra: Record<string, unknown> = {}): void {
  writeIssue(id, {
    kind: "story",
    title: id,
    partOf: "e",
    merged: false,
    createdAt: nextAt(),
    updatedAt: nextAt(),
    ...extra,
  });
}

export function seedProject(workspace?: string, setupCommand?: string): void {
  writeIssue("p", {
    kind: "project",
    title: "Proj",
    ...(workspace ? { workspace } : {}),
    ...(setupCommand ? { setupCommand } : {}),
    createdAt: nextAt(),
    updatedAt: nextAt(),
  });
  writeRoot("e", "p");
}

export async function withIssuesDir<T>(fn: () => Promise<T>): Promise<T> {
  const saved = process.env.ISSUES_DIR;
  process.env.ISSUES_DIR = dir;
  refreshStorePathsFromEnv();
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.ISSUES_DIR;
    else process.env.ISSUES_DIR = saved;
    refreshStorePathsFromEnv();
  }
}

export async function createCleanWorktree(storyId = "a"): Promise<string> {
  const workspace = initRepo();
  seedProject(workspace);
  writeStory(storyId);
  const path = trackWorktree(workspace, "p", storyId);
  expect(
    (await runIssueCli(["story", "worktree", "create", storyId], { env: env() })).status,
  ).toBe(0);
  return path;
}

export function useStoryWorktreeCliFixtures(): void {
  useCliTestFixtures();
  afterEach(() => {
    removeTrackedWorktrees();
    rmSync(conversationsRoot(), { recursive: true, force: true });
    resetConversationMetaIndexForTests();
  });
}
