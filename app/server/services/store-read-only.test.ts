import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeWorkRoot } from "./effort-store.test-helpers.js";

let root: string;
let issuesDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "issue-tracker-store-read-only-"));
  issuesDir = join(root, "issues");
  mkdirSync(issuesDir, { recursive: true });
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", issuesDir);
  vi.stubEnv("ISSUE_TRACKER_STORE_READ_ONLY", "1");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function seedProject(id: string): void {
  mkdirSync(join(issuesDir, id), { recursive: true });
  writeFileSync(
    join(issuesDir, id, "issue.json"),
    `${JSON.stringify(
      {
        id,
        kind: "project",
        title: "Demo",
        order: 0,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      null,
      2,
    )}\n`,
  );
  writeWorkRoot(issuesDir, { id: "r", effort: `${id}-effort`, project: id });
}

describe("ISSUE_TRACKER_STORE_READ_ONLY", () => {
  it("allows reads and refuses create without changing the store", async () => {
    seedProject("demo");
    const before = readdirSync(issuesDir).sort();

    const { list, create } = await import("./issues.js");

    expect(list().issues.map((issue) => issue.id).sort()).toEqual(["demo", "r"]);

    await expect(
      create({ kind: "story", title: "New", partOf: "r" }),
    ).rejects.toMatchObject({
      code: "read_only",
      status: 403,
    });

    expect(readdirSync(issuesDir).sort()).toEqual(before);
    expect(existsSync(join(issuesDir, "demo-effort", "items", "new"))).toBe(false);
  });

  it("accepts writes when guest is set beside read-only", async () => {
    vi.stubEnv("ISSUE_TRACKER_GUEST", "1");
    vi.resetModules();
    seedProject("demo");

    const { create } = await import("./issues.js");
    await expect(
      create({ kind: "story", title: "New", partOf: "r" }),
    ).resolves.toMatchObject({ id: "new", kind: "story" });
  });
});
