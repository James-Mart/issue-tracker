import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeWorkRoot } from "../services/effort-store.test-helpers.js";
import {
  createBranchCommits,
  createGitWorkspaceWithOrigin,
  type GitWorkspaceWithOrigin,
} from "../services/git-origin.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";

let dir: string;
let fixture: GitWorkspaceWithOrigin;
let server: Server;
let baseUrl: string;

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

function readStoryJson(id: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, id, "issue.json"), "utf8")) as Record<
    string,
    unknown
  >;
}

async function postPush(
  id: string,
  body: unknown = {},
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${baseUrl}/api/issues/${id}/push`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-push-route-"));
  fixture = createGitWorkspaceWithOrigin("issue-tracker-push-route-git-");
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
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  rmSync(dir, { recursive: true, force: true });
  fixture.cleanup();
});

describe("POST /api/issues/:id/push", () => {
  it("pushes the Story branch and returns 200 with PushStoryResult", async () => {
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

    const { status, json } = await postPush("a");
    expect(status).toBe(200);
    expect(json).toEqual({
      storyId: "a",
      branchName: "feat/a",
      pushedCommitCount: 2,
    });
  });

  it("refuses a non-empty request body with 400 validation", async () => {
    createBranchCommits(fixture.workspace, "feat/a", { count: 1 });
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

    const { status, json } = await postPush("a", { force: true });
    expect(status).toBe(400);
    expect(json).toMatchObject({
      code: "validation",
      error: expect.stringContaining("force"),
    });
  });

  it("maps conflict refusals to 409 JSON with reason and extra fields", async () => {
    createBranchCommits(fixture.workspace, "feat/a", { count: 1 });
    createBranchCommits(fixture.workspace, "feat/b", {
      from: "feat/a",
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

    const { status, json } = await postPush("b");
    expect(status).toBe(409);
    expect(json).toEqual({
      code: "conflict",
      error: "Push a first",
      reason: "push-ancestor-unpushed",
      ancestorStoryId: "a",
    });
    expect(readStoryJson("b").needsAttention).toBeUndefined();
  });
});
