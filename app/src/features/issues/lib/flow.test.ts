import { describe, expect, it } from "vitest";
import type { DerivedState, IssueRecord } from "@server/schemas";
import { visibleIssues } from "@server/services/archived-visibility";
import { partitionCockpitBuckets } from "../components/flow-buckets-sections";
import { flowBuckets, isReadyWorkFlowItem } from "./flow";

type RootRecord = Extract<IssueRecord, { kind: "root" }>;
type StoryRecord = Extract<IssueRecord, { kind: "story" }>;

const t0 = "2026-07-01T00:00:00.000Z";

function project(id: string): IssueRecord {
  return {
    id,
    kind: "project",
    title: id,
    trunk: "main",
    mergePolicy: "manual",
    maxImplementingRuns: 1,
    order: 0,
    createdAt: t0,
    updatedAt: t0,
  };
}

function root(id: string, partOf: string): RootRecord {
  return {
    id,
    kind: "root",
    title: id,
    partOf,
    effort: `${partOf}-effort`,
    order: 0,
    createdAt: t0,
    updatedAt: t0,
    needsAttention: false,
    attentionReason: null,
    archived: false,
    releasedAt: t0,
  };
}

function story(id: string, partOf: string): StoryRecord {
  return {
    id,
    kind: "story",
    title: id,
    partOf,
    order: 0,
    createdAt: t0,
    updatedAt: t0,
    branchName: id,
    merged: false,
    reviewedTasks: [],
    needsAttention: false,
    attentionReason: null,
    archived: false,
  };
}

function ids(items: { issue: IssueRecord }[]): string[] {
  return items.map((item) => item.issue.id);
}

describe("flowBuckets", () => {
  it("assigns each work root to exactly one bucket by precedence", () => {
    const issues = [
      project("p"),
      root("flight-root", "p"),
      story("flight-story", "flight-root"),
      story("pr-story", "flight-root"),
      root("done-root", "p"),
      { ...story("merged-story", "done-root"), merged: true, mergedAt: t0 },
      root("ready-root", "p"),
      story("ready-story", "ready-root"),
    ];
    const derived: Record<string, DerivedState> = {
      "flight-root": { blocked: false, rootStatus: "in-progress" },
      "flight-story": { blocked: false, storyStatus: "in-progress" },
      "pr-story": { blocked: false, storyStatus: "pr-open" },
      "done-root": { blocked: false, rootStatus: "done" },
      "merged-story": { blocked: false, storyStatus: "merged" },
      "ready-root": { blocked: false, rootStatus: "todo" },
      "ready-story": { blocked: false, storyStatus: "not-started" },
    };

    const buckets = flowBuckets(issues, derived, { projectId: "p" });

    expect(ids(buckets.queue)).toEqual([]);
    expect(ids(buckets.recentlyMerged)).toEqual(["done-root"]);
    expect(ids(buckets.ready).sort()).toEqual(["flight-root", "ready-root"]);
    expect(ids(buckets.readyToLand)).toEqual(["pr-story"]);
  });

  it("locks cockpit vs project Flow Ready agreement across projects", () => {
    const issues = [
      project("project-a"),
      project("project-b"),
      root("a-live-ready", "project-a"),
      { ...root("a-archived-ready", "project-a"), archived: true },
      root("b-live-ready", "project-b"),
    ];
    const derived: Record<string, DerivedState> = {
      "a-live-ready": { blocked: false, rootStatus: "todo" },
      "a-archived-ready": { blocked: false, rootStatus: "todo" },
      "b-live-ready": { blocked: false, rootStatus: "todo" },
    };

    const visible = visibleIssues(issues, false);

    const cockpitReady = ids(
      partitionCockpitBuckets(flowBuckets(visible, derived, {})).buckets.ready,
    );
    expect(cockpitReady.sort()).toEqual(["a-live-ready", "b-live-ready"]);

    const projectAReady = ids(
      partitionCockpitBuckets(
        flowBuckets(visible, derived, { projectId: "project-a" }),
      ).buckets.ready,
    );
    expect(projectAReady).toEqual(["a-live-ready"]);
  });

  it("orders the queue parked, running, paused, then waiting by position", () => {
    const issues = [
      project("p"),
      root("idle", "p"),
      {
        ...root("running", "p"),
        needsAttention: true,
        attentionReason: "Auto-start failed: down",
      },
      { ...root("parked-later", "p"), workParkedAt: "2026-07-02T00:00:00.000Z" },
      { ...root("parked-earlier", "p"), workParkedAt: "2026-06-01T00:00:00.000Z" },
      { ...root("paused", "p"), workQueuePosition: 4 },
      { ...root("waiting-late", "p"), workQueuedAt: t0, workQueuePosition: 3 },
      { ...root("waiting-middle", "p"), workQueuedAt: t0, workQueuePosition: 2 },
      { ...root("waiting-early", "p"), workQueuedAt: t0, workQueuePosition: 1 },
    ];
    const derived: Record<string, DerivedState> = {
      idle: { blocked: false, rootStatus: "todo" },
      running: { blocked: false, rootStatus: "in-progress", liveRun: true },
      "parked-later": { blocked: false, rootStatus: "todo", implementingOpen: true },
      "parked-earlier": { blocked: false, rootStatus: "todo", implementingOpen: true },
      paused: { blocked: false, rootStatus: "todo", implementingOpen: true },
      "waiting-late": { blocked: false, rootStatus: "todo" },
      "waiting-middle": { blocked: false, rootStatus: "todo" },
      "waiting-early": { blocked: false, rootStatus: "todo" },
    };

    const buckets = flowBuckets(issues, derived, { projectId: "p" });

    expect(ids(buckets.ready)).toEqual(["idle"]);
    expect(ids(buckets.queue)).toEqual([
      "parked-earlier",
      "parked-later",
      "running",
      "paused",
      "waiting-early",
      "waiting-middle",
      "waiting-late",
    ]);
    expect(
      partitionCockpitBuckets(buckets).needsAttention.map((item) => item.issue.id),
    ).not.toContain("running");
  });

  it("accepts a slotless root with an in-progress Story in Ready", () => {
    const issues = [project("p"), root("open-root", "p"), story("open-story", "open-root")];
    const derived: Record<string, DerivedState> = {
      "open-root": { blocked: false, rootStatus: "in-progress" },
      "open-story": { blocked: false, storyStatus: "in-progress" },
    };

    const buckets = flowBuckets(issues, derived, { projectId: "p" });

    expect(ids(buckets.ready)).toEqual(["open-root"]);
    expect(ids(buckets.queue)).toEqual([]);
    expect(isReadyWorkFlowItem(buckets.ready[0]!, issues, derived)).toBe(true);
  });
});
