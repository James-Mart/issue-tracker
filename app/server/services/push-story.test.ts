import { ChildProcess, type ChildProcessByStdio } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeWorkRoot } from "./effort-store.test-helpers.js";
import {
  installGhStub,
  type RecordedGhCall,
} from "./gh-spawner.test-helpers.js";
import {
  advanceRemoteBranch,
  createBranchCommits,
  createGitWorkspaceWithOrigin,
  git,
  type GitWorkspaceWithOrigin,
} from "./git-origin.test-helpers.js";
import type { GitWriteSpawner } from "./git-write.js";

const AT = "2026-07-09T14:00:00.000Z";

let dir: string;
let fixture: GitWorkspaceWithOrigin;
let ghCalls: RecordedGhCall[] = [];
let pushStory: typeof import("./push-story.js").pushStory;
let setGhSpawnerForTests: typeof import("./delivery.js").setGhSpawnerForTests;
let setGitWriteSpawnerForTests: typeof import("./git-write.js").setGitWriteSpawnerForTests;

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

function readIssueJson(id: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, id, "issue.json"), "utf8")) as Record<
    string,
    unknown
  >;
}

function mockGitWriteChild(opts: {
  code: number;
  stderr: string;
}): ChildProcessByStdio<null, Readable, Readable> {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = Object.assign(new ChildProcess(), {
    stdin: null,
    stdout,
    stderr,
    stdio: [null, stdout, stderr, undefined, undefined] as const,
  });
  setImmediate(() => {
    if (opts.stderr) child.stderr.emit("data", opts.stderr);
    child.emit("close", opts.code);
  });
  return child;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-push-story-"));
  fixture = createGitWorkspaceWithOrigin("issue-tracker-push-story-git-");
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);

  writeIssue("p", {
    kind: "project",
    title: "P",
    order: 0,
    workspace: fixture.workspace,
    createdAt: AT,
    updatedAt: AT,
  });
  writeWorkRoot(dir, { id: "e", effort: "p-effort", project: "p" });

  ({ pushStory } = await import("./push-story.js"));
  ({ setGhSpawnerForTests } = await import("./delivery.js"));
  ({ setGitWriteSpawnerForTests } = await import("./git-write.js"));
  ghCalls = installGhStub(setGhSpawnerForTests);
});

afterEach(() => {
  setGhSpawnerForTests(null);
  setGitWriteSpawnerForTests(null);
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
  fixture.cleanup();
});

describe("pushStory", () => {
  it("pushes a Story branch to origin, returns pushedCommitCount, and skips gh when prUrl is unset", async () => {
    createBranchCommits(fixture.workspace, "feat/a", { count: 2 });
    writeIssue("a", {
      kind: "story",
      title: "A",
      partOf: "e",
      order: 0,
      branchName: "feat/a",
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });

    const result = await pushStory("a");
    expect(result).toEqual({
      storyId: "a",
      branchName: "feat/a",
      pushedCommitCount: 2,
    });

    const localSha = git(fixture.workspace, ["rev-parse", "refs/heads/feat/a"]);
    const remoteSha = git(fixture.origin, ["rev-parse", "refs/heads/feat/a"]);
    const trackingSha = git(fixture.workspace, [
      "rev-parse",
      "refs/remotes/origin/feat/a",
    ]);
    expect(remoteSha).toBe(localSha);
    expect(trackingSha).toBe(localSha);
    expect(ghCalls).toEqual([]);

    const second = await pushStory("a");
    expect(second).toEqual({
      storyId: "a",
      branchName: "feat/a",
      pushedCommitCount: 0,
    });
  });

  it("refreshes recorded PR facts when the Story has a prUrl", async () => {
    createBranchCommits(fixture.workspace, "feat/pr", { count: 1 });
    writeIssue("a", {
      kind: "story",
      title: "A",
      partOf: "e",
      order: 0,
      branchName: "feat/pr",
      merged: false,
      prUrl: "https://github.com/acme/widgets/pull/12",
      createdAt: AT,
      updatedAt: AT,
    });

    await pushStory("a");
    expect(ghCalls).toHaveLength(1);
    expect(ghCalls[0]?.args.slice(0, 2)).toEqual(["api", "graphql"]);
  });

  it("refuses push-ancestor-unpushed until the lowest unpushed ancestor is pushed, without setting needsAttention", async () => {
    createBranchCommits(fixture.workspace, "feat/a", { count: 1 });
    createBranchCommits(fixture.workspace, "feat/b", {
      from: "feat/a",
      count: 1,
    });
    createBranchCommits(fixture.workspace, "feat/c", {
      from: "feat/b",
      count: 1,
    });

    writeIssue("a", {
      kind: "story",
      title: "A",
      partOf: "e",
      order: 0,
      branchName: "feat/a",
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });
    writeIssue("b", {
      kind: "story",
      title: "B",
      partOf: "e",
      order: 1,
      stackedOn: "a",
      branchName: "feat/b",
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });
    writeIssue("c", {
      kind: "story",
      title: "C",
      partOf: "e",
      order: 2,
      stackedOn: "b",
      branchName: "feat/c",
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });

    await expect(pushStory("c")).rejects.toMatchObject({
      code: "conflict",
      message: "Push a first",
      details: {
        reason: "push-ancestor-unpushed",
        ancestorStoryId: "a",
      },
    });
    expect(git(fixture.origin, ["branch", "--list", "feat/c"])).toBe("");
    expect(readIssueJson("c").needsAttention).toBeUndefined();

    await pushStory("a");

    await expect(pushStory("c")).rejects.toMatchObject({
      code: "conflict",
      message: "Push b first",
      details: {
        reason: "push-ancestor-unpushed",
        ancestorStoryId: "b",
      },
    });

    expect(await pushStory("b")).toEqual({
      storyId: "b",
      branchName: "feat/b",
      pushedCommitCount: 1,
    });
    expect(await pushStory("c")).toEqual({
      storyId: "c",
      branchName: "feat/c",
      pushedCommitCount: 1,
    });
  });

  it("refuses push-diverged on fetch-first and non-fast-forward remote divergence without setting needsAttention", async () => {
    createBranchCommits(fixture.workspace, "feat/div", { count: 1 });
    writeIssue("a", {
      kind: "story",
      title: "Diverged",
      partOf: "e",
      order: 0,
      branchName: "feat/div",
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });

    await pushStory("a");

    // Without fetching first, git reports `(fetch first)` on push.
    advanceRemoteBranch(fixture, "feat/div", "remote.txt", "remote change\n");
    writeFileSync(join(fixture.workspace, "local.txt"), "local change\n");
    git(fixture.workspace, ["add", "local.txt"]);
    git(fixture.workspace, ["commit", "-m", "local diverged commit"]);

    await expect(pushStory("a")).rejects.toMatchObject({
      code: "conflict",
      message:
        'Remote branch "feat/div" has diverged; reconcile locally (pull or rebase), then push again',
      details: {
        reason: "push-diverged",
      },
    });
    expect(readIssueJson("a").needsAttention).toBeUndefined();

    // Fetch origin so git reports `(non-fast-forward)` instead of `(fetch first)`.
    git(fixture.workspace, ["fetch", "origin"]);

    await expect(pushStory("a")).rejects.toMatchObject({
      code: "conflict",
      message:
        'Remote branch "feat/div" has diverged; reconcile locally (pull or rebase), then push again',
      details: {
        reason: "push-diverged",
      },
    });
    expect(readIssueJson("a").needsAttention).toBeUndefined();
  });

  it("surfaces non-diverged git push failures as git-failed without setting needsAttention", async () => {
    createBranchCommits(fixture.workspace, "feat/err", { count: 1 });
    writeIssue("a", {
      kind: "story",
      title: "A",
      partOf: "e",
      order: 0,
      branchName: "feat/err",
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });

    const spawner: GitWriteSpawner = () =>
      mockGitWriteChild({
        code: 128,
        stderr: "fatal: repository permission denied\n",
      });
    setGitWriteSpawnerForTests(spawner);

    await expect(pushStory("a")).rejects.toMatchObject({
      code: "git-failed",
      message: "fatal: repository permission denied",
    });
    expect(readIssueJson("a").needsAttention).toBeUndefined();
  });

  it("rejects invalid targets and missing git workspace preconditions", async () => {
    writeIssue("story-no-branch", {
      kind: "story",
      title: "No branch",
      partOf: "e",
      order: 0,
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });
    writeIssue("story-merged", {
      kind: "story",
      title: "Merged",
      partOf: "e",
      order: 1,
      branchName: "feat/merged",
      merged: true,
      createdAt: AT,
      updatedAt: AT,
    });
    writeIssue("story-missing-branch", {
      kind: "story",
      title: "Missing branch",
      partOf: "e",
      order: 2,
      branchName: "feat/does-not-exist",
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });
    writeIssue("t", {
      kind: "task",
      title: "Task",
      partOf: "story-no-branch",
      order: 0,
      status: "open",
      createdAt: AT,
      updatedAt: AT,
    });

    await expect(pushStory("unknown-id")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(pushStory("t")).rejects.toMatchObject({
      code: "validation",
    });
    await expect(pushStory("story-merged")).rejects.toMatchObject({
      code: "validation",
    });
    await expect(pushStory("story-no-branch")).rejects.toMatchObject({
      code: "validation",
    });
    await expect(pushStory("story-missing-branch")).rejects.toMatchObject({
      code: "validation",
    });

    createBranchCommits(fixture.workspace, "feat/no-origin", { count: 1 });
    git(fixture.workspace, ["remote", "remove", "origin"]);
    writeIssue("story-no-origin", {
      kind: "story",
      title: "No origin",
      partOf: "e",
      order: 3,
      branchName: "feat/no-origin",
      merged: false,
      createdAt: AT,
      updatedAt: AT,
    });

    await expect(pushStory("story-no-origin")).rejects.toMatchObject({
      code: "validation",
      message: 'Project workspace has no configured "origin" remote',
    });
  });
});
