import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeEffortRecord, writeWorkRoot } from "./effort-store.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";
const PROJECT = {
  id: "proj",
  kind: "project",
  title: "Proj",
  createdAt: AT,
  updatedAt: AT,
};
let dir: string;

function writeIssue(id: string, body: unknown, root = dir): void {
  mkdirSync(join(root, id), { recursive: true });
  writeFileSync(
    join(root, id, "issue.json"),
    typeof body === "string" ? body : JSON.stringify(body),
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-list-"));
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);
});

afterEach(() => {
  vi.doUnmock("fs");
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function loadList() {
  const mod = await import("./issues.js");
  return mod.list;
}

describe("list() malformed filter", () => {
  it("excludes malformed dirs, surfaces problems, and never crashes", async () => {
    writeIssue("proj", PROJECT);
    writeWorkRoot(dir, { id: "good-root", effort: "proj-effort", project: "proj" });
    mkdirSync(join(dir, "no-json"), { recursive: true });
    writeIssue("bad-json", "{ not valid json");
    writeIssue("mismatch", {
      id: "other-id",
      kind: "story",
      title: "Mismatch",
      partOf: "good-root",
      createdAt: AT,
      updatedAt: AT,
    });
    writeIssue("dangling", {
      id: "dangling",
      kind: "story",
      title: "Dangling",
      partOf: "ghost",
      createdAt: AT,
      updatedAt: AT,
    });

    const list = await loadList();
    const result = list();

    const ids = result.issues.map((issue) => issue.id).sort();
    expect(ids).toEqual(["dangling", "good-root", "mismatch", "proj"]);

    const problems = result.problems;
    const find = (id: string) => problems.filter((p) => p.id === id);

    expect(find("no-json")[0]?.message).toContain("missing issue.json");
    expect(find("bad-json")[0]?.message).toContain("invalid issue.json");
    expect(find("mismatch")[0]?.message).toContain(
      "does not match directory name",
    );
    expect(find("dangling")[0]?.message).toContain("unknown issue");
  });
});

interface FilesystemChecks {
  count: number;
  issueCount: number;
}

type FsSpy = ReturnType<typeof vi.fn>;

let existsSyncSpy: FsSpy;
let statSyncSpy: FsSpy;
let readdirSyncSpy: FsSpy;

// Project plus one work root, one-shot migrations included.
const CHECKS_FOR_SEEDED_STORE = 186;
// Each further work root lives in its own Effort.
const CHECKS_PER_ISSUE = 42;
// An empty Effort costs this many checks beside any number of issues.
const CHECKS_PER_EMPTY_EFFORT = 31;

// existsSync, statSync, and readdirSync. Content reads and migration writes
// are not checks.
function filesystemCheckCount(): number {
  return (
    existsSyncSpy.mock.calls.length +
    statSyncSpy.mock.calls.length +
    readdirSyncSpy.mock.calls.length
  );
}

function installFilesystemSpies(): void {
  vi.doUnmock("fs");
  vi.resetModules();
  vi.doMock("fs", async (importOriginal) => {
    const actual = await importOriginal<typeof import("fs")>();
    existsSyncSpy = vi.fn(actual.existsSync);
    statSyncSpy = vi.fn(actual.statSync);
    readdirSyncSpy = vi.fn(actual.readdirSync);
    return {
      ...actual,
      existsSync: existsSyncSpy,
      statSync: statSyncSpy,
      readdirSync: readdirSyncSpy,
    };
  });
}

function sawChatJsonlSince(before: number[]): boolean {
  const spies = [existsSyncSpy, statSyncSpy, readdirSyncSpy];
  return spies.some((spy, index) =>
    spy.mock.calls.slice(before[index]).some((call) => String(call[0]).endsWith("chat.jsonl")),
  );
}

// The store sits under its own parent so peer directories (conversations,
// discriminator) are absent.
async function withSpiedIssuesStore<T>(
  seed: (store: string) => void,
  run: (list: Awaited<ReturnType<typeof loadList>>) => T,
): Promise<T> {
  const parent = mkdtempSync(join(tmpdir(), "issue-tracker-list-checks-"));
  const store = join(parent, "issues");
  mkdirSync(store);
  seed(store);
  vi.stubEnv("ISSUES_DIR", store);
  installFilesystemSpies();
  try {
    const list = await loadList();
    return run(list);
  } finally {
    vi.doUnmock("fs");
    vi.resetModules();
    rmSync(parent, { recursive: true, force: true });
  }
}

async function filesystemChecksDuringList(
  roots: number,
  emptyEfforts: number,
): Promise<FilesystemChecks> {
  return withSpiedIssuesStore(
    (store) => {
      writeIssue("proj", PROJECT, store);
      for (let i = 0; i < roots; i++) {
        writeWorkRoot(store, { id: `root-${i}`, effort: `eff-${i}`, project: "proj" });
      }
      for (let i = 0; i < emptyEfforts; i++) {
        writeEffortRecord(store, { id: `empty-${i}`, partOf: "proj" });
      }
    },
    (list) => {
      const before = filesystemCheckCount();
      const issueCount = list().issues.length;
      return { count: filesystemCheckCount() - before, issueCount };
    },
  );
}

describe("list() filesystem checks", () => {
  it("does not look for or report a leftover chat.jsonl", async () => {
    let chatPath = "";
    await withSpiedIssuesStore(
      (store) => {
        writeIssue("proj", PROJECT, store);
        writeWorkRoot(store, { id: "root-a", effort: "eff", project: "proj" });
        chatPath = join(store, "eff", "roots", "root-a", "chat.jsonl");
        writeFileSync(chatPath, "");
      },
      (list) => {
        const before = [existsSyncSpy, statSyncSpy, readdirSyncSpy].map(
          (spy) => spy.mock.calls.length,
        );
        const result = list();
        expect(sawChatJsonlSince(before)).toBe(false);
        expect(result.problems.some((problem) => problem.message.includes("chat.jsonl"))).toBe(
          false,
        );
        expect(readFileSync(chatPath, "utf8")).toBe("");
      },
    );
  });

  it("checks the filesystem a fixed number of times per issue as Efforts grow", async () => {
    const one = await filesystemChecksDuringList(1, 0);
    const two = await filesystemChecksDuringList(2, 0);
    const eight = await filesystemChecksDuringList(8, 0);
    const onePlusEmpty = await filesystemChecksDuringList(1, 5);
    const four = await filesystemChecksDuringList(4, 0);
    const fourPlusEmpty = await filesystemChecksDuringList(4, 5);

    expect(one.issueCount).toBe(2);
    expect(four.issueCount).toBe(5);
    expect(eight.issueCount).toBe(9);
    expect(one.count).toBe(CHECKS_FOR_SEEDED_STORE);
    expect(two.count - one.count).toBe(CHECKS_PER_ISSUE);
    expect(four.count - one.count).toBe(CHECKS_PER_ISSUE * 3);
    expect(eight.count - one.count).toBe(CHECKS_PER_ISSUE * 7);
    expect(onePlusEmpty.count - one.count).toBe(CHECKS_PER_EMPTY_EFFORT * 5);
    expect(fourPlusEmpty.count - four.count).toBe(CHECKS_PER_EMPTY_EFFORT * 5);
  });
});
