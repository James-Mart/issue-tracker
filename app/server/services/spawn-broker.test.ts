import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from "vitest";
import { git } from "../../cli-story-worktree.test-fixtures.js";
import { runGh, setGhSpawnerForTests } from "./delivery.js";
import { closeGitBlobSessionsForTests, readPathAtCommit } from "./git-blob-batch.js";
import { runGit, setGitSpawnerForTests } from "./git-read.js";
import { runGitWrite, setGitWriteSpawnerForTests } from "./git-write.js";
import { installBrokerSpawners, type SpawnBroker } from "./spawn-broker.js";

const serverLaunches = vi.hoisted(() => ({ count: 0 }));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const counted = <F extends (...args: never[]) => unknown>(launch: F): F =>
    ((...args: Parameters<F>) => {
      serverLaunches.count += 1;
      return launch(...args);
    }) as F;
  return {
    ...actual,
    spawn: counted(actual.spawn),
    spawnSync: counted(actual.spawnSync),
    exec: counted(actual.exec),
    execSync: counted(actual.execSync),
    execFile: counted(actual.execFile),
    execFileSync: counted(actual.execFileSync),
  };
});

let repo: string;
let sha: string;
let broker: SpawnBroker;
let launch: MockInstance<SpawnBroker["launch"]>;
const originalPath = process.env.PATH;

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "issue-tracker-spawn-broker-"));
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.name", "Broker Test"]);
  git(repo, ["config", "user.email", "broker@example.test"]);
  writeFileSync(join(repo, "a.txt"), "alpha\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "init"]);
  sha = git(repo, ["rev-parse", "HEAD"]);

  const bin = join(repo, ".bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), '#!/bin/sh\necho "stub gh $*"\n');
  chmodSync(join(bin, "gh"), 0o755);
  process.env.PATH = `${bin}:${originalPath}`;

  broker = installBrokerSpawners();
  launch = vi.spyOn(broker, "launch");
  serverLaunches.count = 0;
});

afterAll(() => {
  closeGitBlobSessionsForTests();
  broker.stop();
  setGitSpawnerForTests(null);
  setGitWriteSpawnerForTests(null);
  setGhSpawnerForTests(null);
  process.env.PATH = originalPath;
  rmSync(repo, { recursive: true, force: true });
});

describe("broker-backed spawners", () => {
  it("launch every git read, git write, and gh call in the broker and nothing in the server process", async () => {
    launch.mockClear();

    await expect(runGit(["rev-parse", "HEAD"], repo)).resolves.toBe(`${sha}\n`);
    await expect(readPathAtCommit(repo, sha, "a.txt")).resolves.toBe("alpha\n");
    writeFileSync(join(repo, "b.txt"), "beta\n");
    await runGitWrite(["add", "b.txt"], repo);
    await runGitWrite(["commit", "-m", "second"], repo);
    await expect(runGh(["pr", "list"], repo)).resolves.toBe("stub gh pr list\n");
    await expect(
      Promise.all([
        runGit(["rev-list", "--count", "HEAD"], repo),
        runGit(["log", "-1", "--format=%s"], repo),
        runGit(["show", "HEAD:b.txt"], repo),
      ]),
    ).resolves.toEqual(["2\n", "second\n", "beta\n"]);

    expect(
      launch.mock.calls.map(([request]) => [request.program, request.args[0]]),
    ).toEqual([
      ["git", "rev-parse"],
      ["git", "cat-file"],
      ["git", "add"],
      ["git", "commit"],
      ["gh", "pr"],
      ["git", "rev-list"],
      ["git", "log"],
      ["git", "show"],
    ]);
    expect(serverLaunches.count).toBe(0);
  });
});
