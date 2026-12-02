// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { ApiError } from "@/lib/api/errors";
import type { DerivedState, IssueRecord } from "@server/schemas";
import { resetCockpitLaunchStore } from "../store/use-cockpit-launch-store";
import { CockpitPage } from "./cockpit-page";
import { TopBar } from "./top-bar";

const mutate = vi.fn();
const mockState = vi.hoisted(() => ({
  issues: [] as IssueRecord[],
  derived: {} as Record<string, DerivedState>,
  hookOnError: undefined as ((err: Error) => void) | undefined,
  hookOnSuccess: undefined as ((root: { id: string; workQueuedAt?: string }) => void) | undefined,
}));

vi.mock("../api/queries", () => ({
  useIssuesQuery: () => ({
    data: { issues: mockState.issues, derived: mockState.derived },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    isFetching: false,
  }),
  useCockpitEffortsQuery: () => ({
    data: { efforts: [] },
    isLoading: false,
    error: null,
  }),
  useProjectPullRequestsQuery: () => ({
    data: undefined,
    error: null,
  }),
  useChannelSessionsQuery: () => ({
    data: [],
    isLoading: false,
  }),
}));

vi.mock("@/features/agents/api/mutations", () => ({
  useCancelConversationRun: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
  useSendConversationMessage: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
}));

vi.mock("@/features/agents/api/queries", () => ({
  useAgentModelsQuery: () => ({
    data: { models: [{ id: "composer-2.5", displayName: "Composer 2.5" }] },
    isLoading: false,
  }),
}));

vi.mock("../api/mutations", () => ({
  useEnqueueWorkRoot: (
    issueId: string,
    options?: {
      onError?: (err: Error) => void;
      onSuccess?: (root: { id: string; workQueuedAt?: string }) => void;
    },
  ) => ({
    mutate: (...args: unknown[]) => {
      mockState.hookOnError = options?.onError;
      mockState.hookOnSuccess = options?.onSuccess;
      mutate(issueId, ...args);
    },
    isPending: false,
  }),
  useCreateChannelSession: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
  useDequeueWorkRoot: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
  useReorderQueuePosition: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
  useUpdateIssue: () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));

vi.mock("../hooks/use-confirm-channel-live-run", () => ({
  useConfirmChannelLiveRun: () => ({
    confirmIfLiveRun: (action: () => void) => action(),
    awaitingConfirm: false,
    confirming: false,
    dialog: null,
  }),
}));

vi.mock("../store/use-issue-ui-store", () => ({
  useIssueUiStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ openProjectDialog: vi.fn() }),
}));

vi.mock("./restart-control", () => ({
  RestartControl: () => null,
}));

vi.mock("./backup-chip", () => ({
  BackupChip: () => null,
}));

const t0 = "2026-07-01T00:00:00.000Z";

function project(id: string): IssueRecord {
  return {
    id,
    kind: "project",
    title: `Project ${id}`,
    trunk: "main",
    mergePolicy: "manual",
    maxImplementingRuns: 1,
    order: 0,
    createdAt: t0,
    updatedAt: t0,
  };
}

function workRoot(id: string, partOf: string): IssueRecord {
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

function mountCockpit(): { container: HTMLDivElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <MemoryRouter initialEntries={["/"]}>
        <SidebarProvider>
          <TopBar />
          <CockpitPage />
        </SidebarProvider>
      </MemoryRouter>,
    );
  });
  return { container, root };
}

function section(container: ParentNode, key: string): HTMLElement | null {
  return container.querySelector(`section[aria-labelledby="cockpit-${key}"]`);
}

function mutateOptions(): {
  onSuccess?: (result: { id: string; workQueuedAt?: string }) => void;
  onError?: (err: Error) => void;
} {
  return {
    onSuccess: mockState.hookOnSuccess,
    onError: mockState.hookOnError,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  mutate.mockReset();
  mockState.issues = [];
  mockState.derived = {};
  mockState.hookOnError = undefined;
  mockState.hookOnSuccess = undefined;
  resetCockpitLaunchStore();
});

describe("CockpitPage start work", () => {
  it("rolls a failed work launch back to Ready with a named fault while another row stays startable", () => {
    mockState.issues = [
      project("p-a"),
      workRoot("auth-hardening", "p-a"),
      workRoot("push-notifications", "p-a"),
    ];
    mockState.derived = {
      "auth-hardening": { blocked: false, rootStatus: "todo" },
      "push-notifications": { blocked: false, rootStatus: "todo" },
    };

    const { container } = mountCockpit();
    act(() => {
      (
        container.querySelector(
          '[data-testid="flow-row-queue"]',
        ) as HTMLButtonElement
      ).click();
    });
    act(() => {
      mutateOptions().onError?.(new ApiError("failed", 500, { error: "nope" }));
    });

    expect(section(container, "queue")).toBeNull();
    expect(section(container, "ready")?.textContent).toContain("auth-hardening");
    expect(
      container.querySelector('[data-testid="flow-row-launch-fault"]')
        ?.textContent,
    ).toBe("auth-hardening — Couldn't queue this work. Queue it again.");
    expect(container.querySelector('[data-live="true"]')).toBeNull();
    expect(container.querySelector('[data-live="false"]')?.textContent).toContain(
      "all quiet",
    );
    expect(
      section(container, "ready")?.querySelectorAll(
        '[data-testid="flow-row-queue"]',
      ).length,
    ).toBe(2);
  });

  it("silently follows a later issues GET that disagrees with optimistic placement", () => {
    mockState.issues = [
      project("p-a"),
      workRoot("auth-hardening", "p-a"),
    ];
    mockState.derived = {
      "auth-hardening": { blocked: false, rootStatus: "todo" },
    };

    const { container, root } = mountCockpit();
    act(() => {
      (
        container.querySelector(
          '[data-testid="flow-row-queue"]',
        ) as HTMLButtonElement
      ).click();
    });
    act(() => {
      mutateOptions().onSuccess?.({ id: "sess-1" });
    });
    expect(section(container, "queue")?.textContent).toContain(
      "auth-hardening",
    );

    mockState.derived = {
      "auth-hardening": { blocked: false, rootStatus: "todo" },
    };
    act(() => {
      root.render(
        <MemoryRouter initialEntries={["/"]}>
          <SidebarProvider>
            <TopBar />
            <CockpitPage />
          </SidebarProvider>
        </MemoryRouter>,
      );
    });

    expect(section(container, "queue")).toBeNull();
    expect(section(container, "ready")?.textContent).toContain("auth-hardening");
    expect(container.querySelector('[data-testid="flow-row-launch-fault"]')).toBeNull();
    expect(container.querySelector('[data-live="false"]')?.textContent).toContain(
      "all quiet",
    );
  });
});
