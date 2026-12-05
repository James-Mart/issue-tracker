import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import type { Server } from "http";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GhSpawner } from "../services/delivery.js";
import { writeWorkRoot } from "../services/effort-store.test-helpers.js";
import {
  installGhStub,
  mockGhChild,
  type RecordedGhCall,
} from "../services/gh-spawner.test-helpers.js";
import {
  createBranchCommits,
  createGitWorkspaceWithOrigin,
  type GitWorkspaceWithOrigin,
} from "../services/git-origin.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";
let dir: string;
let workspace: string;
let server: Server;
let baseUrl: string;
let ghCalls: RecordedGhCall[] = [];
let setGhSpawnerForTests: (next: GhSpawner | null) => void;

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

function readStoryJson(id: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, id, "issue.json"), "utf8"));
}

async function postMerge(
  id: string,
  body: unknown = {},
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${baseUrl}/api/issues/${id}/merge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json =
    res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, json };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-merge-route-"));
  workspace = mkdtempSync(join(tmpdir(), "issue-tracker-merge-route-ws-"));
  ghCalls = [];
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);

  writeIssue("p", {
    kind: "project",
    title: "P",
    order: 0,
    workspace,
    createdAt: AT,
    updatedAt: AT,
  });
  writeWorkRoot(dir, { id: "e", effort: "p-effort", project: "p" });
  writeIssue("a", {
    kind: "story",
    title: "A",
    partOf: "e",
    order: 0,
    branchName: "feat/a",
    merged: false,
    prUrl: "https://github.com/acme/widgets/pull/42",
    createdAt: AT,
    updatedAt: AT,
  });

  ({ setGhSpawnerForTests } = await import("../services/delivery.js"));
  setGhSpawnerForTests(null);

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
  setGhSpawnerForTests(null);
  vi.unstubAllEnvs();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  rmSync(dir, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
});

describe("POST /api/issues/:id/merge", () => {
  it("forwards auto and matchHeadCommit to the merge service", async () => {
    ghCalls = installGhStub(setGhSpawnerForTests);

    const { status } = await postMerge("a", {
      auto: true,
      matchHeadCommit: "deadbeef",
    });
    expect(status).toBe(204);
    expect(ghCalls[0]?.args).toEqual([
      "pr",
      "merge",
      "42",
      "--merge",
      "-R",
      "acme/widgets",
      "--auto",
      "--match-head-commit",
      "deadbeef",
    ]);
  });

  it("surfaces a gh failure as an error body", async () => {
    ghCalls = installGhStub(setGhSpawnerForTests, () =>
      mockGhChild({
        code: 1,
        stderr: "merge not allowed: repository rule violations\n",
      }),
    );

    const { status, json } = await postMerge("a", {});
    expect(status).toBe(502);
    expect(json).toMatchObject({
      error: expect.stringContaining("merge not allowed"),
      code: "gh-failed",
    });
    expect(readStoryJson("a").merged).toBe(false);
  });

  describe("unpushed-commits guard", () => {
    let gitFixture: GitWorkspaceWithOrigin;

    beforeEach(() => {
      gitFixture = createGitWorkspaceWithOrigin("issue-tracker-merge-unpushed-");
      writeIssue("p", {
        kind: "project",
        title: "P",
        order: 0,
        workspace: gitFixture.workspace,
        createdAt: AT,
        updatedAt: AT,
      });
    });

    afterEach(() => {
      gitFixture.cleanup();
    });

    it("refuses with 409 unpushed-commits before any gh call", async () => {
      createBranchCommits(gitFixture.workspace, "feat/a", { count: 1 });
      ghCalls = installGhStub(setGhSpawnerForTests);

      const { status, json } = await postMerge("a", {});
      expect(status).toBe(409);
      expect(json).toEqual({
        code: "conflict",
        error: "1 unpushed commit",
        reason: "unpushed-commits",
        unpushedCommitCount: 1,
      });
      expect(ghCalls).toEqual([]);
      expect(readStoryJson("a").merged).toBe(false);
      expect(readStoryJson("a").needsAttention).toBeUndefined();
    });
  });
});
