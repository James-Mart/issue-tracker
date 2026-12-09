import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GhSpawner } from "../services/delivery.js";
import type { GitSpawner } from "../services/git-read.js";
import type { GitWriteSpawner } from "../services/git-write.js";
import { mockChild } from "../services/pr-comment-mirror-harness.js";
import { forceRemoveWorktree } from "../worktree-test-cleanup.js";

const AT = "2026-07-09T14:00:00.000Z";
const ORIGIN_REPO = "acme/widgets";
const PR_URL = "https://github.com/acme/widgets/pull/7";
const EFFORT_ID = "external-change";
const ROOT_ID = "pr-7";
const STORY_ID = "pr-head";
const REVIEW_ID = "pr-head-review";

let dir: string;
let bare: string;
let repo: string;
let headSha: string;
let baseSha = "";
let upstreamSha = "";
let firstSha = "";
let crossRepository = false;
let server: Server;
let baseUrl: string;
let setGhSpawnerForTests: (next: GhSpawner | null) => void;
let setGitSpawnerForTests: (next: GitSpawner | null) => void;
let setGitWriteSpawnerForTests: (next: GitWriteSpawner | null) => void;
const fetches: string[][] = [];
const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "Tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "Tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
};

function git(args: string[], cwd?: string): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: gitEnv,
  }).trim();
}

function prViewJson(): string {
  return JSON.stringify({
    number: 7,
    url: PR_URL,
    title: "External change",
    baseRefName: "main",
    headRefName: "pr-head",
    headRefOid: headSha,
    isCrossRepository: crossRepository,
  });
}

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

function seedRepo(): void {
  bare = mkdtempSync(join(tmpdir(), "issue-tracker-pr-bare-"));
  repo = mkdtempSync(join(tmpdir(), "issue-tracker-pr-repo-"));
  git(["init", "--bare", "-b", "main"], bare);
  git(["init", "-b", "main"], repo);
  writeFileSync(join(repo, "file.txt"), "base\n");
  git(["add", "file.txt"], repo);
  git(["commit", "-m", "base"], repo);
  git(["remote", "add", "origin", bare], repo);
  git(["push", "-u", "origin", "main"], repo);
  git(["checkout", "-q", "-b", "pr-head"], repo);
  writeFileSync(join(repo, "file.txt"), "changed\n");
  git(["add", "file.txt"], repo);
  git(["commit", "-m", "External change"], repo);
  headSha = git(["rev-parse", "HEAD"], repo);
  git(["push", "origin", "pr-head"], repo);
  git(["--git-dir", bare, "update-ref", "refs/pull/7/head", headSha]);
  git(["checkout", "-q", "main"], repo);
  writeFileSync(join(repo, "later.txt"), "later\n");
  git(["add", "later.txt"], repo);
  git(["commit", "-m", "main moved"], repo);
  git(["push", "origin", "main"], repo);
}

/**
 * Local `main` and `origin/main` sit on the old base; the remote branch is
 * ahead. The pull request head has no local branch, as with a fork.
 */
function seedStaleBase(): void {
  bare = mkdtempSync(join(tmpdir(), "issue-tracker-pr-bare-"));
  repo = mkdtempSync(join(tmpdir(), "issue-tracker-pr-repo-"));
  git(["init", "--bare", "-b", "main"], bare);
  git(["init", "-b", "main"], repo);
  writeFileSync(join(repo, "file.txt"), "base\n");
  git(["add", "file.txt"], repo);
  git(["commit", "-m", "base"], repo);
  baseSha = git(["rev-parse", "HEAD"], repo);
  git(["remote", "add", "origin", bare], repo);
  git(["push", "-u", "origin", "main"], repo);
  writeFileSync(join(repo, "upstream.txt"), "up\n");
  git(["add", "upstream.txt"], repo);
  git(["commit", "-m", "upstream"], repo);
  upstreamSha = git(["rev-parse", "HEAD"], repo);
  git(["push", "origin", "main"], repo);
  git(["update-ref", "refs/remotes/origin/main", baseSha], repo);
  git(["reset", "--hard", baseSha], repo);
  git(["checkout", "-q", "-b", "pr-head", upstreamSha], repo);
  writeFileSync(join(repo, "file.txt"), "changed\n");
  git(["add", "file.txt"], repo);
  git(["commit", "-m", "External change"], repo);
  firstSha = git(["rev-parse", "HEAD"], repo);
  writeFileSync(join(repo, "second.txt"), "second\n");
  git(["add", "second.txt"], repo);
  git(["commit", "-m", "Second"], repo);
  headSha = git(["rev-parse", "HEAD"], repo);
  git(["push", "origin", "pr-head"], repo);
  git(["--git-dir", bare, "update-ref", "refs/pull/7/head", headSha]);
  git(["checkout", "-q", "main"], repo);
  git(["branch", "-D", "pr-head"], repo);
}

function seedProject(story: Record<string, unknown> | undefined): void {
  writeIssue("p", {
    kind: "project",
    title: "P",
    workspace: repo,
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
  if (!story) return;
  writeIssue("s", {
    kind: "story",
    title: "Ship it",
    partOf: "p",
    order: 0,
    createdAt: AT,
    updatedAt: AT,
    ...story,
  });
}

function installFetchRecorder(): void {
  fetches.length = 0;
  setGitWriteSpawnerForTests((command, args, options) => {
    if (args[0] === "fetch") fetches.push(args);
    return spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  });
}

async function boot(
  story?: Record<string, unknown>,
  seed: () => void = seedRepo,
): Promise<void> {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-pr-reviews-"));
  crossRepository = false;
  seed();
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);
  seedProject(story);
  ({ setGhSpawnerForTests } = await import("../services/delivery.js"));
  ({ setGitSpawnerForTests } = await import("../services/git-read.js"));
  ({ setGitWriteSpawnerForTests } = await import("../services/git-write.js"));
  setGitSpawnerForTests((command, args, options) => {
    if (args[0] === "remote" && args[1] === "get-url") {
      return mockChild({ stdout: `https://github.com/${ORIGIN_REPO}.git\n` });
    }
    return spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  });
  const spawner: GhSpawner = () => mockChild({ stdout: prViewJson() });
  setGhSpawnerForTests(spawner);
  installFetchRecorder();
  const { createApp } = await import("../app.js");
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("expected TCP listen address");
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

async function teardown(): Promise<void> {
  const { resetGitFactsForTests } = await import("../services/git-facts.js");
  await resetGitFactsForTests();
  if (repo) forceRemoveWorktree(repo, "p", STORY_ID);
  if (setGhSpawnerForTests) setGhSpawnerForTests(null);
  if (setGitSpawnerForTests) setGitSpawnerForTests(null);
  if (setGitWriteSpawnerForTests) setGitWriteSpawnerForTests(null);
  vi.unstubAllEnvs();
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
  if (dir) rmSync(dir, { recursive: true, force: true });
  if (repo) rmSync(repo, { recursive: true, force: true });
  if (bare) rmSync(bare, { recursive: true, force: true });
}

function postPr(pr: string): Promise<Response> {
  return fetch(`${baseUrl}/api/projects/p/reviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pr }),
  });
}

function readJson(...path: string[]): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, EFFORT_ID, ...path), "utf8")) as Record<
    string,
    unknown
  >;
}

function readItem(id: string): Record<string, unknown> {
  return readJson("items", id, "issue.json");
}

function expectStoryCheckoutAtHead(): void {
  const checkout = readItem(STORY_ID).worktreePath as string;
  expect(checkout).toEqual(expect.any(String));
  expect(git(["rev-parse", "HEAD"], checkout)).toBe(headSha);
  expect(git(["rev-parse", "--abbrev-ref", "HEAD"], checkout)).toBe("pr-head");
}

describe("POST /api/projects/:projectId/reviews { pr }", () => {
  beforeEach(() => boot());
  afterEach(teardown);

  it("opens a pull request with no Story as an Effort and serves its range", async () => {
    const created = await postPr("7");
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ reviewId: REVIEW_ID, created: true });
    expect(git(["rev-parse", "refs/pull/7/head"], repo)).toBe(headSha);

    expect(readJson("effort.json")).toMatchObject({
      title: "External change",
      partOf: "p",
      mergeBase: "main",
    });
    expect(readJson("roots", ROOT_ID, "root.json")).toMatchObject({ mergeBase: "main" });
    expect(readItem(STORY_ID)).toMatchObject({
      kind: "story",
      partOf: ROOT_ID,
      title: "External change",
      branchName: "pr-head",
      prUrl: PR_URL,
      locked: true,
      merged: false,
    });
    expect(readItem("external-change-2")).toMatchObject({
      kind: "task",
      partOf: STORY_ID,
      title: "External change",
      status: "done",
      commits: [headSha],
    });
    const review = readJson("items", STORY_ID, "review", "review.json");
    expect(review).toMatchObject({ id: REVIEW_ID, kind: "review", story: STORY_ID });
    expect(review.pr).toBeUndefined();
    expect(review.worktreePath).toBeUndefined();
    expectStoryCheckoutAtHead();

    const again = await postPr("acme/widgets#7");
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ reviewId: REVIEW_ID, created: false });

    const commits = await fetch(`${baseUrl}/api/projects/p/reviews/${REVIEW_ID}/commits`);
    expect(commits.status).toBe(200);
    expect(await commits.json()).toMatchObject({
      mergeBase: "main",
      mergeBaseRef: "origin/main",
      tip: headSha,
    });
    const commitBody = (await fetch(
      `${baseUrl}/api/projects/p/reviews/${REVIEW_ID}/commits`,
    ).then((res) => res.json())) as { commits: Array<{ sha: string; subject: string }> };
    expect(commitBody.commits.map((commit) => commit.sha)).toEqual([headSha]);
    expect(commitBody.commits[0]?.subject).toBe("External change");

    const diff = await fetch(
      `${baseUrl}/api/projects/p/reviews/${REVIEW_ID}/diff?scope=all`,
    );
    expect(diff.status).toBe(200);
    const diffBody = (await diff.json()) as { patch: string };
    expect(diffBody.patch).toContain("file.txt");
    expect(diffBody.patch).toContain("+changed");
  });
});

describe("pull request Effort against a fetched remote base", () => {
  beforeEach(() => boot(undefined, seedStaleBase));
  afterEach(teardown);

  it("diffs origin/<baseRef> when the local base and a fork disagree with GitHub", async () => {
    crossRepository = true;
    const created = await postPr("7");
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ reviewId: REVIEW_ID, created: true });
    expect(git(["rev-parse", "main"], repo)).toBe(baseSha);
    expect(git(["rev-parse", "origin/main"], repo)).toBe(upstreamSha);
    expect(fetches).toEqual([
      ["fetch", "origin", "main"],
      ["fetch", "origin", "+refs/pull/7/head:refs/pull/7/head"],
    ]);
    expect(
      ["external-change-2", "second"].map((id) => readItem(id)),
    ).toMatchObject([
      { partOf: STORY_ID, status: "done", commits: [firstSha], order: 0 },
      { partOf: STORY_ID, status: "done", commits: [headSha], order: 1 },
    ]);
    expectStoryCheckoutAtHead();

    const commits = await fetch(`${baseUrl}/api/projects/p/reviews/${REVIEW_ID}/commits`);
    expect(commits.status).toBe(200);
    const commitBody = (await commits.json()) as {
      mergeBase: string;
      mergeBaseRef: string;
      commits: Array<{ sha: string; subject: string }>;
    };
    expect(commitBody.mergeBase).toBe("main");
    expect(commitBody.mergeBaseRef).toBe("origin/main");
    expect(commitBody.commits.map((commit) => commit.sha)).toEqual([firstSha, headSha]);
    expect(commitBody.commits.map((commit) => commit.subject)).toEqual([
      "External change",
      "Second",
    ]);

    const diff = await fetch(
      `${baseUrl}/api/projects/p/reviews/${REVIEW_ID}/diff?scope=all`,
    );
    expect(diff.status).toBe(200);
    const diffBody = (await diff.json()) as { patch: string };
    expect(diffBody.patch).toContain("file.txt");
    expect(diffBody.patch).toContain("second.txt");
    expect(diffBody.patch).not.toContain("upstream.txt");

    const first = await fetch(
      `${baseUrl}/api/projects/p/reviews/${REVIEW_ID}/diff?scope=${firstSha}`,
    );
    const firstBody = (await first.json()) as { patch: string };
    expect(first.status).toBe(200);
    expect(firstBody.patch).toContain("file.txt");
    expect(firstBody.patch).not.toContain("second.txt");

    const second = await fetch(
      `${baseUrl}/api/projects/p/reviews/${REVIEW_ID}/diff?scope=${headSha}`,
    );
    const secondBody = (await second.json()) as { patch: string };
    expect(second.status).toBe(200);
    expect(secondBody.patch).toContain("second.txt");
    expect(secondBody.patch).not.toContain("file.txt");

    const progress = await fetch(
      `${baseUrl}/api/projects/p/reviews/${REVIEW_ID}/progress`,
    );
    expect(progress.status).toBe(200);
    expect(await progress.json()).toMatchObject({
      all: { total: 2 },
      commits: {
        [firstSha]: { total: 1 },
        [headSha]: { total: 1 },
      },
    });
  });
});
