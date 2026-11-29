import { describe, expect, it, vi } from "vitest";
import { derive } from "./derive";
import type { Issue } from "../schemas";

const outlineVersions = vi.hoisted(() => new Map<string, number>());

vi.mock("./effort-outline.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./effort-outline.js")>()),
  latestOutlineVersionIfAny: (effortId: string) => outlineVersions.get(effortId),
}));

let clock = 0;
function nextAt(): string {
  clock += 1;
  return new Date(Date.UTC(2026, 6, 9, 14, 0, clock)).toISOString();
}

const root = (
  id: string,
  effort = "eff",
  partOf = "p",
  extra: Partial<Extract<Issue, { kind: "root" }>> = {},
): Issue => ({
  id,
  kind: "root",
  title: id,
  partOf,
  effort,
  order: 0,
  needsAttention: false,
  attentionReason: null,
  archived: false,
  createdAt: nextAt(),
  updatedAt: nextAt(),
  ...extra,
});

const branch = (
  id: string,
  partOf: string,
  extra: Partial<Extract<Issue, { kind: "story" }>> = {},
  order = 0,
): Issue => ({
  id,
  kind: "story",
  title: id,
  partOf,
  order,
  merged: false,
  reviewedTasks: [],
  needsAttention: false,
  attentionReason: null,
  archived: false,
  createdAt: nextAt(),
  updatedAt: nextAt(),
  ...extra,
});

const commit = (
  id: string,
  partOf: string,
  extra: Partial<Extract<Issue, { kind: "task" }>> = {},
  order = 0,
): Issue => ({
  id,
  kind: "task",
  title: id,
  partOf,
  order,
  status: "todo",
  commits: [],
  needsAttention: false,
  attentionReason: null,
  archived: false,
  createdAt: nextAt(),
  updatedAt: nextAt(),
  ...extra,
});

const project = (
  id: string,
  order = 0,
  extra: Partial<Extract<Issue, { kind: "project" }>> = {},
): Issue => ({
  id,
  kind: "project",
  title: id,
  trunk: "main",
  mergePolicy: "manual",
  maxImplementingRuns: 1,
  order,
  createdAt: nextAt(),
  updatedAt: nextAt(),
  ...extra,
});

describe("derive - commit blocked", () => {
  it("blocks a todo commit when an earlier sibling is not done", () => {
    const issues = [
      project("p"),
      root("e"),
      branch("b", "e", { branchName: "feat/b" }),
      commit("c1", "b", {}, 0),
      commit("c2", "b", {}, 1),
    ];
    const { byId } = derive(issues);
    expect(byId.c1.blocked).toBe(false);
    expect(byId.c2.blocked).toBe(true);
  });
});

describe("derive - branch status", () => {
  it("is pr-open when all child commits are done and a prUrl is set", () => {
    const issues = [
      project("p"),
      root("e"),
      branch("b", "e", { branchName: "feat/b", prUrl: "http://pr/1" }),
      commit("c1", "b", { status: "done", commits: ["a"] }),
      commit("c2", "b", { status: "done", commits: ["b"] }),
    ];
    expect(derive(issues).byId.b.storyStatus).toBe("pr-open");
  });
});

describe("derive - root rollup", () => {
  it("is done when every Story in the root is merged", () => {
    const issues = [
      project("p"),
      root("e"),
      branch("b1", "e", { merged: true, branchName: "x" }),
      branch("b2", "e", { merged: true, branchName: "y" }),
    ];
    expect(derive(issues).byId.e.rootStatus).toBe("done");
  });
});

describe("derive - review coverage", () => {
  it("is false when a task is injected after the review", () => {
    const issues = [
      project("p"),
      root("e"),
      branch("b", "e", {
        branchName: "feat/b",
        review: "passed",
        reviewedTasks: ["c1"],
      }),
      commit("c1", "b", { status: "done", commits: ["a"] }, 0),
      commit("c2", "b", { status: "done", commits: ["b"] }, 1),
    ];
    expect(derive(issues).byId.b.reviewCurrent).toBe(false);
  });
});

describe("derive - effective mergePolicy", () => {
  it("gives every Story in a stack its work root's policy", () => {
    const issues = [
      project("p", 0, { mergePolicy: "merge" }),
      root("e", "eff", "p", { mergePolicy: "fast-forward" }),
      branch("base", "e", { branchName: "feat/base" }),
      branch("child", "e", { stackedOn: "base" }),
    ];
    const { byId } = derive(issues);
    expect(byId.base.mergePolicy).toBe("fast-forward");
    expect(byId.child.mergePolicy).toBe("fast-forward");
  });
});

describe("derive - behind the outline", () => {
  it("ignores merged Stories and roots whose open Stories cover the latest version", () => {
    outlineVersions.set("eff", 3);
    const issues = [
      project("p"),
      root("landed"),
      branch("landed-story", "landed", { merged: true, coversOutlineVersion: 1 }),
      root("current"),
      branch("current-story", "current", { coversOutlineVersion: 3 }),
    ];
    const derived = derive(issues).byId;
    expect(derived.landed.behind).toBe(false);
    expect(derived["landed-story"].behind).toBe(false);
    expect(derived.current.behind).toBe(false);
  });

  it("marks an open Story, its tasks, and its root behind an older outline version", () => {
    outlineVersions.set("eff", 3);
    const issues = [
      project("p"),
      root("open"),
      branch("stale", "open", { coversOutlineVersion: 1 }),
      commit("stale-task", "stale", { coversOutlineVersion: 1 }),
    ];
    const derived = derive(issues).byId;
    expect(derived.open.behind).toBe(true);
    expect(derived.stale.behind).toBe(true);
    expect(derived["stale-task"].behind).toBe(true);
  });
});
