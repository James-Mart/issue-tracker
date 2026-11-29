// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IssueDetail } from "@server/schemas";
import {
  resetCockpitLaunchStore,
  useCockpitLaunchStore,
} from "../store/use-cockpit-launch-store";
import { tabsForIssueDetail } from "../lib/issue-detail-tabs";
import { IssueDetailTabs } from "./issue-detail-tabs";

vi.mock("../hooks/use-channel-tab-indicator", () => ({
  useChannelTabIndicator: () => null,
}));

vi.mock("../api/queries", () => ({
  useIssuesQuery: () => ({ data: { issues: [], derived: {} } }),
  useIssueAgentRunsQuery: () => ({ data: undefined }),
}));

vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

vi.mock("./channel-transcript-panel", () => ({
  ChannelTranscriptPanel: () => <div data-testid="channel-transcript-panel" />,
}));

const t0 = "2026-08-01T00:00:00.000Z";

function workRoot(): IssueDetail {
  return {
    id: "ship",
    kind: "root",
    title: "ship",
    partOf: "issue-tracker",
    effort: "capture",
    order: 0,
    createdAt: t0,
    updatedAt: t0,
    needsAttention: false,
    attentionReason: null,
    archived: false,
    description: "",
    version: "1",
  };
}

function mountTabs(issue: IssueDetail = workRoot()): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <MemoryRouter>
        <IssueDetailTabs
          issue={issue}
          projectId="issue-tracker"
          tabs={tabsForIssueDetail(issue)}
          overview={<div>Overview body</div>}
        />
      </MemoryRouter>,
    );
  });
  return container;
}

function selectedTab(container: ParentNode): string | undefined {
  return Array.from(container.querySelectorAll('[role="tab"]'))
    .find((tab) => tab.getAttribute("aria-selected") === "true")
    ?.textContent?.trim();
}

function tabNamed(container: ParentNode, label: string): HTMLButtonElement {
  return Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
    el.textContent?.includes(label),
  ) as HTMLButtonElement;
}

afterEach(() => {
  document.body.innerHTML = "";
  resetCockpitLaunchStore();
});

describe("IssueDetailTabs once-only launch channel open", () => {
  it("keeps Overview after a later write while the same pending is still set", () => {
    const container = mountTabs();

    act(() => {
      useCockpitLaunchStore.getState().beginLaunch("ship", "work");
    });
    expect(selectedTab(container)).toContain("Implementing");

    act(() => {
      tabNamed(container, "Overview").click();
    });

    expect(selectedTab(container)).toContain("Overview");
    expect(useCockpitLaunchStore.getState().pending).toMatchObject({
      issueId: "ship",
      kind: "work",
    });
  });

  it("does not switch tabs when beginLaunch is for another issue", () => {
    const container = mountTabs();

    act(() => {
      useCockpitLaunchStore.getState().beginLaunch("other", "work");
    });

    expect(selectedTab(container)).toContain("Overview");
  });
});
