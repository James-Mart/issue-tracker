// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DerivedState, IssueDetail, IssueRecord } from "@server/schemas";
import { GitStackPanel } from "./git-stack-panel";
import { RootMergeSettingsRows, rootMergeSettingsFor } from "./issue-root-merge-settings";

vi.mock("../api/mutations", () => ({
  useUpdateIssue: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>(
    "react-router-dom",
  );
  return { ...actual, useParams: () => ({ projectId: "platform" }) };
});

vi.mock("@/features/reviews/components/story-code-review-row", () => ({
  StoryCodeReviewRow: () => null,
}));

const t0 = "2026-08-10T12:00:00.000Z";

const project: IssueRecord = {
  kind: "project",
  id: "platform",
  title: "Platform",
  trunk: "develop",
  mergePolicy: "pull-request",
  maxImplementingRuns: 1,
  order: 0,
  createdAt: t0,
  updatedAt: t0,
};

const workRoot: Extract<IssueDetail, { kind: "root" }> = {
  kind: "root",
  id: "ship",
  title: "ship",
  partOf: "platform",
  effort: "platform-effort",
  order: 0,
  archived: false,
  needsAttention: false,
  attentionReason: null,
  createdAt: t0,
  updatedAt: t0,
  description: "",
  version: "v1",
};

const queryState: {
  issues: IssueRecord[];
  derived: Record<string, DerivedState>;
} = {
  issues: [project],
  derived: {},
};

vi.mock("../api/queries", () => ({
  useIssuesQuery: () => ({
    data: {
      issues: queryState.issues,
      derived: queryState.derived,
      problems: [],
    },
  }),
  useIssueDetailQuery: () => ({ data: undefined, error: null }),
  useProjectWorktreesQuery: () => ({ data: undefined, isError: false }),
}));

function mount(ui: React.ReactElement): { container: HTMLDivElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(ui);
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
  queryState.issues = [project];
  queryState.derived = {};
});

describe("work root merge settings", () => {
  it("edits the merge base and policy on a work root", () => {
    const settings = rootMergeSettingsFor(workRoot, {
      issues: [project, workRoot],
      derived: { ship: { blocked: false, mergeSettingsLock: { locked: false } } },
    });
    if (!settings) throw new Error("expected merge settings for the work root");
    const { container } = mount(<RootMergeSettingsRows issue={workRoot} {...settings} />);
    const button = container.querySelector("[data-testid=merge-base-field] button");

    expect(button).toBeInstanceOf(HTMLButtonElement);
    expect(button?.textContent).toContain("develop (project trunk)");
    expect(container.textContent).toContain("Merge policy");
    expect(container.textContent).toContain("Inherit (Pull request)");
  });
});
