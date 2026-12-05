import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runIssueCli } from "./cli-program.js";
import {
  env,
  nextAt,
  useCliTestFixtures,
  writeIssue,
  writeRoot,
} from "./cli.test-helpers.js";
import {
  createBranchCommits,
  createGitWorkspaceWithOrigin,
  type GitWorkspaceWithOrigin,
} from "./server/services/git-origin.test-helpers.js";

useCliTestFixtures();

let gitFixture: GitWorkspaceWithOrigin;

beforeEach(() => {
  gitFixture = createGitWorkspaceWithOrigin("issue-cli-ops-push-");

  writeIssue("p", {
    kind: "project",
    title: "Proj",
    workspace: gitFixture.workspace,
    createdAt: nextAt(),
    updatedAt: nextAt(),
  });
  writeRoot("e", "p");
  writeIssue("a", {
    kind: "story",
    title: "Story A",
    partOf: "e",
    order: 0,
    branchName: "feat/a",
    merged: false,
    createdAt: nextAt(),
    updatedAt: nextAt(),
  });
  writeIssue("b", {
    kind: "story",
    title: "Story B",
    partOf: "e",
    order: 1,
    stackedOn: "a",
    branchName: "feat/b",
    merged: false,
    createdAt: nextAt(),
    updatedAt: nextAt(),
  });
});

afterEach(() => {
  gitFixture.cleanup();
});

describe("issue push CLI", () => {
  it("pushes via `issue push <id>` and `issue story push <id>` and surfaces ancestor refusal", async () => {
    createBranchCommits(gitFixture.workspace, "feat/a", { count: 1 });
    createBranchCommits(gitFixture.workspace, "feat/b", {
      from: "feat/a",
      count: 2,
    });

    const blocked = await runIssueCli(["story", "push", "b"], { env: env() });
    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain("Push a first");

    const pushedA = await runIssueCli(["push", "a"], { env: env() });
    expect(pushedA.status).toBe(0);
    expect(pushedA.stdout).toBe(
      "storyId: a\nbranchName: feat/a\npushedCommitCount: 1\n",
    );

    const pushedB = await runIssueCli(["story", "push", "b"], { env: env() });
    expect(pushedB.status).toBe(0);
    expect(pushedB.stdout).toBe(
      "storyId: b\nbranchName: feat/b\npushedCommitCount: 2\n",
    );
  });
});
