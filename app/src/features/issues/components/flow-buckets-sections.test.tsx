import { describe, expect, it } from "vitest";
import type { DerivedState, IssueRecord } from "@server/schemas";
import type { FlowBuckets, FlowItem } from "../lib/flow";
import { partitionCockpitBuckets } from "./flow-buckets-sections";

const t0 = "2026-07-01T00:00:00.000Z";

function story(id: string, needsAttention = false): IssueRecord {
  return {
    id,
    kind: "story",
    title: id,
    partOf: "r",
    order: 0,
    createdAt: t0,
    updatedAt: t0,
    branchName: id,
    merged: false,
    reviewedTasks: [],
    needsAttention,
    attentionReason: needsAttention ? "check" : null,
    archived: false,
  };
}

function root(id: string, needsAttention = false): IssueRecord {
  return {
    id,
    kind: "root",
    title: id,
    partOf: "p",
    effort: "eff",
    order: 0,
    createdAt: t0,
    updatedAt: t0,
    needsAttention,
    attentionReason: needsAttention ? "check" : null,
    archived: false,
  };
}

function row(issue: IssueRecord, state?: DerivedState): FlowItem {
  return { issue, state };
}

function emptyBuckets(
  overrides: Partial<FlowBuckets> = {},
): FlowBuckets {
  return {
    readyToLand: [],
    ready: [],
    queue: [],
    recentlyMerged: [],
    ...overrides,
  };
}

describe("partitionCockpitBuckets", () => {
  it("lifts needs-attention rows out of lifecycle buckets", () => {
    const flagged = row(root("flagged", true), {
      blocked: false,
      rootStatus: "todo",
    });
    const ready = row(root("ready"), { blocked: false, rootStatus: "todo" });
    const inFlight = row(root("flight"), {
      blocked: false,
      rootStatus: "in-progress",
    });

    const partitioned = partitionCockpitBuckets(
      emptyBuckets({
        ready: [flagged, ready],
        queue: [inFlight],
      }),
    );

    expect(partitioned.needsAttention.map((item) => item.issue.id)).toEqual([
      "flagged",
    ]);
    expect(partitioned.buckets.ready.map((item) => item.issue.id)).toEqual([
      "ready",
    ]);
    expect(partitioned.buckets.queue.map((item) => item.issue.id)).toEqual([
      "flight",
    ]);
  });

  it("lifts a flagged ready-to-land Story and keeps a flagged queued root at its position", () => {
    const landing = row(story("landing", true), {
      blocked: false,
      storyStatus: "pr-open",
    });
    const queued = row(root("queued", true), {
      blocked: false,
      rootStatus: "in-progress",
    });

    const partitioned = partitionCockpitBuckets(
      emptyBuckets({
        readyToLand: [landing],
        queue: [queued],
      }),
    );

    expect(partitioned.needsAttention.map((item) => item.issue.id)).toEqual([
      "landing",
    ]);
    expect(partitioned.buckets.readyToLand).toEqual([]);
    expect(partitioned.buckets.queue.map((item) => item.issue.id)).toEqual([
      "queued",
    ]);
  });
});
