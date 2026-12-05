import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeWorkRoot } from "./effort-store.test-helpers.js";
import {
  installGhStub,
  mockGhChild,
  type RecordedGhCall,
} from "./gh-spawner.test-helpers.js";
import {
  createBranchCommits,
  createGitWorkspaceWithOrigin,
  type GitWorkspaceWithOrigin,
} from "./git-origin.test-helpers.js";

const AT = "2026-07-10T14:00:00.000Z";

let dir: string;
let fixture: GitWorkspaceWithOrigin;
let ghCalls: RecordedGhCall[] = [];
let mergeStory: typeof import("./merge-story.js").mergeStory;
let pushStory: typeof import("./push-story.js").pushStory;
let setGhSpawnerForTests: typeof import("./delivery.js").setGhSpawnerForTests;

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

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-merge-story-"));
  fixture = createGitWorkspaceWithOrigin("issue-tracker-merge-story-git-");
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);

  writeIssue("p", {
    kind: "project",
    title: "Proj",
    workspace: fixture.workspace,
    createdAt: AT,
    updatedAt: AT,
  });
  writeWorkRoot(dir, { id: "e", effort: "p-effort", project: "p" });
  writeIssue("a", {
    kind: "story",
    title: "Story A",
    partOf: "e",
    order: 0,
    branchName: "feat/a",
    merged: false,
    prUrl: "https://github.com/acme/widgets/pull/42",
    createdAt: AT,
    updatedAt: AT,
  });
  writeIssue("sibling", {
    kind: "story",
    title: "Sibling",
    partOf: "e",
    order: 1,
    branchName: "feat/sibling",
    merged: false,
    createdAt: AT,
    updatedAt: AT,
  });

  ({ mergeStory } = await import("./merge-story.js"));
  ({ pushStory } = await import("./push-story.js"));
  ({ setGhSpawnerForTests } = await import("./delivery.js"));
  ghCalls = installGhStub(setGhSpawnerForTests);
});

afterEach(() => {
  setGhSpawnerForTests(null);
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
  fixture.cleanup();
});

describe("mergeStory", () => {
  it("invokes gh pr merge --merge with repo from prUrl and project workspace cwd", async () => {
    await mergeStory("a");
    expect(ghCalls[0]).toEqual({
      args: ["pr", "merge", "42", "--merge", "-R", "acme/widgets"],
      cwd: fixture.workspace,
    });
    expect(ghCalls).toHaveLength(2);
    expect(ghCalls[1]?.args.slice(0, 2)).toEqual(["api", "graphql"]);
  });

  it("leaves every field untouched when gh fails", async () => {
    writeIssue("before", {
      kind: "story",
      title: "Before snapshot",
      partOf: "e",
      order: 4,
      branchName: "feat/before",
      merged: false,
      needsRebase: "feat/old",
      createdAt: AT,
      updatedAt: AT,
    });
    ghCalls = installGhStub(setGhSpawnerForTests, () =>
      mockGhChild({
        code: 1,
        stderr: "merge not allowed\n",
      }),
    );

    await expect(mergeStory("a")).rejects.toThrow("merge not allowed");
    expect(readStoryJson("a").merged).toBe(false);
    expect(readStoryJson("sibling").needsRebase).toBeUndefined();
    expect(readStoryJson("before").merged).toBe(false);
    expect(readStoryJson("before").needsRebase).toBe("feat/old");
  });

  it("refuses unpushed-commits (singular) before any gh call without setting needsAttention", async () => {
    createBranchCommits(fixture.workspace, "feat/a", { count: 1 });

    await expect(mergeStory("a")).rejects.toMatchObject({
      code: "conflict",
      message: "1 unpushed commit",
      details: {
        reason: "unpushed-commits",
        unpushedCommitCount: 1,
      },
    });
    expect(ghCalls).toEqual([]);
    expect(readStoryJson("a").merged).toBe(false);
    expect(readStoryJson("a").needsAttention).toBeUndefined();
  });

  it("refuses unpushed-commits (plural) before gh and succeeds once pushed", async () => {
    createBranchCommits(fixture.workspace, "feat/a", { count: 3 });

    await expect(mergeStory("a")).rejects.toMatchObject({
      code: "conflict",
      message: "3 unpushed commits",
      details: {
        reason: "unpushed-commits",
        unpushedCommitCount: 3,
      },
    });
    expect(ghCalls).toEqual([]);

    await pushStory("a");
    ghCalls = installGhStub(setGhSpawnerForTests);
    await mergeStory("a");

    expect(ghCalls[0]).toEqual({
      args: ["pr", "merge", "42", "--merge", "-R", "acme/widgets"],
      cwd: fixture.workspace,
    });
    expect(readStoryJson("a").merged).toBe(true);
  });
});
