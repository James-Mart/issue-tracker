// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewPlanningSessionDialog } from "./outline-new-planning-session";

const { mutate } = vi.hoisted(() => ({
  mutate: vi.fn(),
}));

vi.mock("../api/mutations", () => ({
  useStartEffortPlanningSession: () => ({
    mutate,
    isPending: false,
  }),
}));

vi.mock("./planner-model-select", () => ({
  PlannerModelSelect: () => null,
}));

function mount(): { container: HTMLDivElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <NewPlanningSessionDialog
        effortId="spec"
        bodyVersion={3}
        open
        onOpenChange={() => undefined}
        onStarted={() => undefined}
      />,
    );
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
  mutate.mockReset();
});

describe("NewPlanningSessionDialog", () => {
  it("keeps the title outside the scrolling brief and starts with the brief", () => {
    mount();

    const dialog = document.body.querySelector(
      '[data-testid="outline-new-planning-session-dialog"]',
    );
    const title = dialog?.querySelector("h2");
    const body = dialog?.querySelector(
      '[data-testid="outline-new-planning-session-body"]',
    );
    expect(title?.textContent).toBe("New planning session");
    expect(body?.contains(title!)).toBe(false);
    expect(dialog?.textContent).toContain("outline v3");

    const brief = document.body.querySelector(
      '[data-testid="outline-new-planning-brief"]',
    ) as HTMLTextAreaElement;
    const start = document.body.querySelector(
      '[data-testid="outline-new-planning-session-start"]',
    ) as HTMLButtonElement;
    expect(start.disabled).toBe(true);

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(brief, "Split the tabs");
      brief.dispatchEvent(new Event("input", { bubbles: true }));
      brief.dispatchEvent(new Event("change", { bubbles: true }));
    });

    act(() => {
      start.click();
    });

    expect(mutate).toHaveBeenCalledWith(
      { brief: "Split the tabs" },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });
});
