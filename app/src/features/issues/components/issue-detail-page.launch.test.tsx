// @vitest-environment happy-dom
import { act } from "react";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { channelSessionListItem } from "../test/channel-session-list-item";
import { useCockpitLaunchStore } from "../store/use-cockpit-launch-store";
import {
  rootDetail,
  rootRecord,
  mockState,
  mountDetail,
  mutate,
  mutateOptions,
  project,
  sendMessageMutate,
  storyRecord,
  taskRecord,
} from "./issue-detail-page.launch.test-helpers";

describe("Issue detail launch — work root implementing", () => {
  function seedRoot(): void {
    mockState.issue = rootDetail("auth-hardening", "p-a");
    mockState.issues = [
      project("p-a"),
      rootRecord("auth-hardening", "p-a"),
    ];
    mockState.derived = {
      "auth-hardening": { blocked: false, rootStatus: "todo" },
    };
  }

  it("restores the quiet ready instrument with a named 409 fault", () => {
    seedRoot();
    mockState.issues = [
      project("p-a"),
      rootRecord("auth-hardening", "p-a"),
    ];
    const { container } = mountDetail(
      "/projects/p-a/issues/auth-hardening?tab=implementing",
    );
    act(() => {
      (
        container.querySelector(
          '[data-testid="implementing-queue"]',
        ) as HTMLButtonElement
      ).click();
    });
    act(() => {
      mutateOptions().onError?.(
        new ApiError(
          'work root "auth-hardening" is already queued',
          409,
        ),
      );
    });

    expect(container.querySelector('[data-live="false"]')?.textContent).toContain(
      "all quiet",
    );
    expect(container.textContent).toContain("todo");
    expect(container.textContent).not.toContain("in progress");
    expect(
      container.querySelector('[data-channel-tab-indicator="active-run"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="channel-launch-pending"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="implementing-queue"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-testid="channel-launch-fault"]')
        ?.textContent,
    ).toContain(
      'work root "auth-hardening" is already queued',
    );
  });

  it("does not create a session when resume send fails", () => {
    seedRoot();
    mockState.issues = [
      project("p-a"),
      rootRecord("auth-hardening", "p-a"),
      storyRecord("story-1", "auth-hardening", "Story one"),
      taskRecord("task-1", "story-1", "todo"),
    ];
    mockState.sessions = [channelSessionListItem({ id: "sess-1" })];
    sendMessageMutate.mockImplementation((_body, options) => {
      options?.onError?.(new ApiError("upstream refused", 500));
    });
    mountDetail("/projects/p-a/issues/auth-hardening");

    act(() => {
      (
        document.querySelector(
          '[data-testid="overview-icon-toolbar-resume-work-loop"]',
        ) as HTMLButtonElement
      ).click();
    });

    expect(mutate).not.toHaveBeenCalled();
    expect(useCockpitLaunchStore.getState().fault).toEqual({
      issueId: "auth-hardening",
      kind: "work",
      errorMessage: "upstream refused",
      status: 500,
    });
  });
});
