import { describe, expect, it } from "vitest";
import { planDeletion } from "./deletion";
import type { Issue } from "../schemas";

const AT = "2026-07-09T14:00:00.000Z";

const project = (id: string): Issue => ({
  id,
  kind: "project",
  title: id,
  trunk: "main",
  mergePolicy: "manual",
  maxImplementingRuns: 1,
  order: 0,
  createdAt: AT,
  updatedAt: AT,
});

const root = (id: string, partOf = "p"): Issue => ({
  id,
  kind: "root",
  title: id,
  partOf,
  effort: "eff",
  order: 0,
  needsAttention: false,
  attentionReason: null,
  archived: false,
  createdAt: AT,
  updatedAt: AT,
});

const branch = (
  id: string,
  partOf: string,
  extra: Partial<Extract<Issue, { kind: "story" }>> = {},
): Issue => ({
  id,
  kind: "story",
  title: id,
  partOf,
  order: 0,
  merged: false,
  reviewedTasks: [],
  needsAttention: false,
  attentionReason: null,
  archived: false,
  createdAt: AT,
  updatedAt: AT,
  ...extra,
});

const commit = (id: string, partOf: string, extra: Partial<Extract<Issue, { kind: "task" }>> = {}): Issue => ({
  id,
  kind: "task",
  title: id,
  partOf,
  order: 0,
  status: "todo",
  commits: [],
  needsAttention: false,
  attentionReason: null,
  archived: false,
  createdAt: AT,
  updatedAt: AT,
  ...extra,
});

describe("planDeletion - containment cascade", () => {
  it("deletes a project, its work roots, Stories, and their Tasks transitively", () => {
    const plan = planDeletion(
      [
        project("p"),
        root("e", "p"),
        branch("b", "e"),
        commit("c", "b"),
      ],
      "p",
    );
    expect([...plan.deleteIds].sort()).toEqual(["b", "c", "e", "p"]);
    expect(plan.repoint).toEqual([]);
  });
});

describe("planDeletion - stackedOn splice", () => {
  it("splices a mid-stack branch to its grandparent fork point", () => {
    const plan = planDeletion(
      [
        root("e"),
        branch("a", "e"),
        branch("b", "e", { stackedOn: "a" }),
        branch("c", "e", { stackedOn: "b" }),
      ],
      "b",
    );
    expect(plan.deleteIds).toEqual(["b"]);
    expect(plan.repoint).toEqual([{ id: "c", to: "a" }]);
  });
});
