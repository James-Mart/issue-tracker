import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import type { Server } from "http";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forceRemoveWorktree } from "../worktree-test-cleanup.js";
import { writeWorkRoot } from "../services/effort-store.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";

let dir: string;
let repo: string;
let commitSha: string;
let server: Server;
let baseUrl: string;

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "Tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "Tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
};

function git(args: string[], cwd = repo): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: gitEnv });
}

function initRepo(): void {
  repo = mkdtempSync(join(tmpdir(), "issue-tracker-reviews-repo-"));
  git(["init", "-b", "main"]);
  writeFileSync(join(repo, "file.txt"), "base\n");
  git(["add", "file.txt"]);
  git(["commit", "-m", "base"]);
  git(["checkout", "-q", "-b", "story"]);
  writeFileSync(join(repo, "file.txt"), "changed\n");
  git(["add", "file.txt"]);
  git(["commit", "-m", "change"]);
  commitSha = git(["rev-parse", "HEAD"]).trim();
}

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

function seedProjectTree(): void {
  writeIssue("p", {
    kind: "project",
    title: "P",
    workspace: repo,
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
  writeWorkRoot(dir, { id: "e", effort: "p-effort", project: "p" });
  writeIssue("s", {
    kind: "story",
    title: "S",
    partOf: "e",
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
  writeIssue("t", {
    kind: "task",
    title: "T",
    partOf: "s",
    commits: [commitSha],
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
}

async function bootReviewsRoute(
  options: { readOnly?: boolean; seed?: () => void } = {},
): Promise<void> {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-reviews-"));
  initRepo();
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);
  vi.stubEnv("ISSUE_TRACKER_STORE_READ_ONLY", options.readOnly ? "1" : "");
  seedProjectTree();
  options.seed?.();

  const { createApp } = await import("../app.js");
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("expected TCP listen address");
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;
}

async function teardownReviewsRoute(): Promise<void> {
  if (repo) forceRemoveWorktree(repo, "p", "s-review");
  vi.unstubAllEnvs();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  rmSync(dir, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
}

afterEach(teardownReviewsRoute);

function openReview(projectId: string, storyId: string): Promise<Response> {
  return fetch(`${baseUrl}/api/projects/${projectId}/reviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ story: storyId }),
  });
}

type ReviewBody = {
  id: string;
  kind: string;
  partOf: string;
  story: string;
  archived: boolean;
  status: string;
  archivedReason?: string;
  createdAt: string;
  updatedAt: string;
};

function readStoryReview(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(dir, "s", "review", "review.json"), "utf8"),
  ) as Record<string, unknown>;
}

async function fetchReview(id: string): Promise<ReviewBody> {
  const res = await fetch(`${baseUrl}/api/projects/p/reviews/${id}`);
  expect(res.status).toBe(200);
  return (await res.json()) as ReviewBody;
}

describe("review record API", () => {
  beforeEach(() => bootReviewsRoute());

  it("stores one review under the story and refuses a second", async () => {
    const created = await openReview("p", "s");
    expect(created.status).toBe(201);
    const first = (await created.json()) as ReviewBody;
    expect(first).toMatchObject({
      id: "s-review",
      kind: "review",
      partOf: "p",
      story: "s",
      archived: false,
      status: "open",
    });
    expect(first.archivedReason).toBeUndefined();

    const again = await openReview("p", "s");
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({
      error: 'story "s" already has review "s-review"',
      code: "conflict",
    });

    const stored = readStoryReview();
    expect(stored).toMatchObject({
      kind: "review",
      story: "s",
      archived: false,
      marks: { all: {}, commits: {} },
      submissions: [],
    });
    expect(stored.status).toBeUndefined();
    expect(stored.worktreePath).toBeUndefined();
    expect(stored.pr).toBeUndefined();
    expect(existsSync(join(dir, "p", "reviews"))).toBe(false);
    expect(existsSync(join(dir, "s-review"))).toBe(false);
  });

  it("archives the review when its Story merges, and a reopen keeps it open", async () => {
    const review = (await (await openReview("p", "s")).json()) as ReviewBody;
    const { update } = await import("../services/issues.js");
    await update("s", { merged: true });

    expect(readStoryReview().archived).toBe(true);
    expect(await fetchReview(review.id)).toMatchObject({
      status: "archived",
      archivedReason: "merged",
    });

    const reopened = await fetch(
      `${baseUrl}/api/projects/p/reviews/${review.id}/reopen`,
      { method: "POST" },
    );
    expect(reopened.status).toBe(200);
    expect(await reopened.json()).toMatchObject({ status: "open", archived: false });

    await update("s", { title: "S renamed" });
    expect((await fetchReview(review.id)).status).toBe("open");
  });

  it("keeps a held tip on a review that still has its own checkout", async () => {
    const { update } = await import("../services/issues.js");
    const { ensureReviewWorktree } = await import("../services/review-worktree.js");
    const { conversationsDir } = await import("../config.js");
    writeIssue("s-review", {
      kind: "review",
      title: "S",
      partOf: "p",
      story: "s",
      archived: false,
      marks: { all: {}, commits: {} },
      submissions: [],
      order: 1,
      createdAt: AT,
      updatedAt: AT,
    });
    await update("s", { branchName: "feat/pr-import-review" });
    const checkout = await ensureReviewWorktree("s-review");
    const stackDir = join(conversationsDir, "hold-stack", "agent-stack");
    mkdirSync(stackDir, { recursive: true });
    const stat = readFileSync(`/proc/${process.pid}/stat`, "utf8");
    const startTime = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
    writeFileSync(
      join(stackDir, "state.json"),
      JSON.stringify({
        conversationId: "hold-stack",
        issueId: "s",
        worktree: checkout,
        port: 1,
        auxPort: 2,
        dataDir: join(stackDir, "data"),
        baseUrl: "http://127.0.0.1:1",
        startedAt: AT,
        processes: [{ role: "api", pid: process.pid, startTime }],
        cursorConversationIds: [],
      }),
    );
    const shas = [commitSha];
    for (const contents of ["one\n", "two\n", "three\n"]) {
      writeFileSync(join(repo, "file.txt"), contents);
      git(["add", "file.txt"]);
      git(["commit", "-m", contents.trim()]);
      shas.push(git(["rev-parse", "HEAD"]).trim());
    }
    await update("t", { commits: shas });
    const held = await fetchReview("s-review");
    expect(held).toMatchObject({
      worktreeSync: { newCommits: 3, ref: "feat/pr-import-review" },
    });
    expect(git(["rev-parse", "HEAD"], checkout).trim()).toBe(commitSha);

    const synced = await fetch(
      `${baseUrl}/api/projects/p/reviews/s-review/worktree/sync`,
      { method: "POST" },
    );
    expect(synced.status).toBe(200);
    expect(await synced.json()).not.toHaveProperty("worktreeSync");
    expect(git(["rev-parse", "HEAD"], checkout).trim()).toBe(shas[shas.length - 1]);
  });
});

describe("review record API read-only", () => {
  const reviewId = "11111111-1111-4111-8111-111111111111";

  beforeEach(() =>
    bootReviewsRoute({
      readOnly: true,
      seed: () =>
        writeIssue(reviewId, {
          kind: "review",
          title: "S",
          partOf: "p",
          story: "s",
          archived: false,
          marks: { all: {}, commits: {} },
          submissions: [],
          order: 0,
          createdAt: AT,
          updatedAt: AT,
        }),
    }),
  );

  it("refuses review writes and still reads the stored review", async () => {
    const before = readFileSync(join(dir, reviewId, "issue.json"), "utf8");

    const created = await openReview("p", "s");
    expect(created.status).toBe(403);
    expect(await created.json()).toMatchObject({ code: "read_only" });

    const archived = await fetch(
      `${baseUrl}/api/projects/p/reviews/${reviewId}/archive`,
      { method: "POST" },
    );
    expect(archived.status).toBe(403);
    expect(await archived.json()).toMatchObject({ code: "read_only" });

    const reopened = await fetch(
      `${baseUrl}/api/projects/p/reviews/${reviewId}/reopen`,
      { method: "POST" },
    );
    expect(reopened.status).toBe(403);
    expect(await reopened.json()).toMatchObject({ code: "read_only" });

    const synced = await fetch(
      `${baseUrl}/api/projects/p/reviews/${reviewId}/worktree/sync`,
      { method: "POST" },
    );
    expect(synced.status).toBe(403);
    expect(await synced.json()).toMatchObject({ code: "read_only" });

    const marked = await fetch(`${baseUrl}/api/projects/p/reviews/${reviewId}/marks`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "all", path: "file.txt", reviewed: true }),
    });
    expect(marked.status).toBe(403);
    expect(await marked.json()).toMatchObject({ code: "read_only" });

    expect(readFileSync(join(dir, reviewId, "issue.json"), "utf8")).toBe(before);

    const read = await fetch(`${baseUrl}/api/projects/p/reviews/${reviewId}`);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ id: reviewId, status: "open" });
  });
});
