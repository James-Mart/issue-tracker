import { expect, it } from "vitest";
import type { Issue } from "@server/schemas";
import { tabsForIssueDetail } from "./issue-detail-tabs";

const AT = "2026-07-09T14:00:00.000Z";

const root = {
  id: "root",
  kind: "root",
  title: "root",
  partOf: "p",
  effort: "eff",
  order: 0,
  needsAttention: false,
  attentionReason: null,
  archived: false,
  createdAt: AT,
  updatedAt: AT,
} satisfies Issue;

const story = {
  id: "story",
  kind: "story",
  title: "Story",
  partOf: "root",
  order: 0,
  merged: false,
  reviewedTasks: [],
  needsAttention: false,
  attentionReason: null,
  archived: false,
  createdAt: AT,
  updatedAt: AT,
} satisfies Issue;

it("gives a work root its implementing channel tab", () => {
  expect(tabsForIssueDetail(root).map((tab) => tab.key)).toEqual(["overview", "implementing"]);
});

it("gives a Story its activity and diff tabs", () => {
  expect(tabsForIssueDetail(story).map((tab) => tab.key)).toEqual(["overview", "agents", "diff"]);
});
