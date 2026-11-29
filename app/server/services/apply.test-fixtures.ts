import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join, relative } from "path";
import { afterEach, beforeEach, vi } from "vitest";
import type { EffortApplyDoc } from "./apply-schema.js";
import { writeEffortRecord, writeWorkRoot } from "./effort-store.test-helpers.js";

export const AT = "2026-07-09T14:00:00.000Z";
export const PROJECT = "proj";
export const EFFORT = "eff";

export let dir: string;

export function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

/** Project `PROJECT` holding Effort `EFFORT`. */
export function seedProjectEffort(): void {
  writeIssue(PROJECT, { kind: "project", title: "Project", order: 0, createdAt: AT, updatedAt: AT });
  writeEffortRecord(dir, { id: EFFORT, partOf: PROJECT, title: "Effort" });
}

/** A work root of `EFFORT`; the Project and Effort are written when absent. */
export function seedWorkRoot(id: string, fields: Record<string, unknown> = {}): void {
  if (!existsSync(join(dir, PROJECT))) seedProjectEffort();
  writeWorkRoot(dir, { id, effort: EFFORT, project: PROJECT, ...fields });
}

/** Directory holding `id`'s record: top-level, or a root or item of an Effort. */
export function recordDir(id: string): string {
  if (existsSync(join(dir, id, "issue.json"))) return join(dir, id);
  for (const name of readdirSync(dir)) {
    for (const nest of ["roots", "items"]) {
      const candidate = join(dir, name, nest, id);
      if (existsSync(candidate)) return candidate;
    }
  }
  return join(dir, id);
}

export function readIssue(id: string): Record<string, unknown> {
  const at = recordDir(id);
  const file = existsSync(join(at, "root.json")) ? "root.json" : "issue.json";
  return JSON.parse(readFileSync(join(at, file), "utf8"));
}

// A stable, order-independent snapshot of every file in the store, used to
// assert that a rejected apply leaves the on-disk state byte-for-byte unchanged.
export function snapshot(): string {
  if (!existsSync(dir)) return "{}";
  const files: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(dir, path)] = readFileSync(path, "utf8");
    }
  };
  walk(dir);
  return JSON.stringify(files);
}

export async function loadService() {
  const apply = (await import("./apply.js")).apply;
  const issues = await import("./issues.js");
  return { apply, ...issues };
}

// One work root under the seeded Effort. `b1` carries a task and a stacked
// child Story (b1s -> b1); `b2` sits beside it.
export function baseDoc(): EffortApplyDoc {
  return {
    project: PROJECT,
    effort: EFFORT,
    root: {
      id: "root-a",
      children: [
        {
          kind: "story",
          id: "b1",
          title: "Branch one",
          children: [
            { kind: "task", id: "c1", title: "Commit one" },
            { kind: "story", id: "b1s", title: "Stacked on one" },
          ],
        },
        { kind: "story", id: "b2", title: "Branch two" },
      ],
    },
  };
}

export function useApplyTestFixtures(): void {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "issue-tracker-apply-"));
    vi.resetModules();
    vi.stubEnv("ISSUES_DIR", dir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
}
