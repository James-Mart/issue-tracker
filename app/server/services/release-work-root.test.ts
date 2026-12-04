import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeEffortRecord, writeWorkRoot } from "./effort-store.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";
let rootDir: string;
let issuesDir: string;

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(issuesDir, id), { recursive: true });
  writeFileSync(
    join(issuesDir, id, "issue.json"),
    JSON.stringify({ id, ...body }),
  );
}

function readRoot(id: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(issuesDir, "spec", "roots", id, "root.json"), "utf8"));
}

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), "issue-tracker-release-"));
  issuesDir = join(rootDir, "issues");
  mkdirSync(issuesDir, { recursive: true });
  writeFileSync(join(issuesDir, ".release-migrated"), "");
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", issuesDir);
  writeIssue("p", {
    kind: "project",
    title: "P",
    workspace: "/tmp/repo",
    mergePolicy: "merge",
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(rootDir, { recursive: true, force: true });
});

async function load() {
  const { releaseWorkRoot } = await import("./release-work-root.js");
  return { releaseWorkRoot };
}

describe("releaseWorkRoot", () => {
  it("marks the plan final and queues the root when the execution gate is off", async () => {
    writeEffortRecord(issuesDir, {
      id: "spec",
      partOf: "p",
      executionGate: false,
      codeApprovalRequired: false,
    });
    writeWorkRoot(issuesDir, { id: "root", effort: "spec", project: "p" });
    writeIssue("s", {
      kind: "story",
      title: "S",
      partOf: "root",
      order: 0,
      createdAt: AT,
      updatedAt: AT,
    });
    const { releaseWorkRoot } = await load();

    const releasedAt = await releaseWorkRoot("root");

    expect(readRoot("root")).toMatchObject({
      releasedAt,
      workQueuedAt: releasedAt,
      workQueuePosition: 1,
    });
    expect(readRoot("root").mergePolicy).toBeUndefined();
  });
});
