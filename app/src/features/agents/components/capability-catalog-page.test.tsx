// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { CapabilityCatalog } from "@server/services/capability-catalog";
import { CapabilityCatalogPage } from "./capability-catalog-page";

const state = vi.hoisted(() => ({
  mobile: false,
  catalog: {
    profiles: [
      {
        id: "read-only",
        title: "Read-only",
        description: "Reads files, git, and the tracker without writing.",
        abilities: [],
        set: {
          settingSources: [],
          inject: [
            { kind: "rule", path: "agents/_issue-tracker-ikigai.md" },
            { kind: "rule", path: "agents/_issue-tracker-cli.md" },
          ],
          customTools: ["issue_read", "git_read"],
          builtins: ["read", "grep"],
          mcp: [],
        },
        roleIds: ["issue-tracker-research"],
      },
      {
        id: "workspace",
        title: "Workspace",
        description: "Edits a worktree and verifies it on a live stack.",
        abilities: [
          "editFiles",
          "runCommands",
          "verificationStack",
          "driveBrowser",
        ],
        set: {
          settingSources: [],
          inject: [
            { kind: "rule", path: "agents/_issue-tracker-ikigai.md" },
            { kind: "rule", path: "agents/_issue-tracker-cli.md" },
          ],
          customTools: ["agent_stack_start"],
          builtins: ["read", "shell", "edit"],
          mcp: ["playwright"],
        },
        roleIds: ["issue-tracker-implementor"],
      },
    ],
    roles: [
      {
        id: "issue-tracker-implementor",
        title: "implementor",
        description: "Implements one Task.",
        profileId: "workspace",
        launch: ["delegable"],
        extension: {
          settingSources: [],
          inject: [
            { kind: "skill", path: "skills/issue-tracker/SKILL.md" },
          ],
          customTools: ["delegate"],
          builtins: [],
          mcp: [],
          supportingDocs: ["vision"],
        },
        effective: [
          {
            kind: "rule",
            value: "agents/_issue-tracker-ikigai.md",
            source: "profile",
          },
          {
            kind: "skill",
            value: "skills/issue-tracker/SKILL.md",
            source: "extension",
          },
          {
            kind: "roleBody",
            value: "agents/issue-tracker-implementor.md",
            source: "role",
          },
          {
            kind: "customTool",
            value: "agent_stack_start",
            source: "profile",
          },
          { kind: "customTool", value: "delegate", source: "extension" },
          { kind: "builtin", value: "read", source: "profile" },
          { kind: "builtin", value: "shell", source: "profile" },
          { kind: "builtin", value: "edit", source: "profile" },
          { kind: "mcp", value: "playwright", source: "profile" },
          { kind: "supportingDoc", value: "vision", source: "extension" },
        ],
        abilities: [
          "editFiles",
          "runCommands",
          "delegate",
          "verificationStack",
          "driveBrowser",
        ],
        addedAbilities: ["delegate"],
        additionCount: 3,
      },
      {
        id: "issue-tracker-research",
        title: "research",
        description: "Answers one question.",
        profileId: "read-only",
        launch: ["delegable"],
        extension: {
          settingSources: [],
          inject: [],
          customTools: [],
          builtins: [],
          mcp: [],
          supportingDocs: [],
        },
        effective: [
          {
            kind: "rule",
            value: "agents/_issue-tracker-ikigai.md",
            source: "profile",
          },
          {
            kind: "roleBody",
            value: "agents/issue-tracker-research.md",
            source: "role",
          },
          { kind: "customTool", value: "issue_read", source: "profile" },
          { kind: "builtin", value: "read", source: "profile" },
        ],
        abilities: [],
        addedAbilities: [],
        additionCount: 0,
      },
    ],
  } satisfies CapabilityCatalog,
}));

vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => state.mobile,
}));

vi.mock("../api/queries", () => ({
  useCapabilityCatalogQuery: () => ({
    isPending: false,
    isError: false,
    error: null,
    data: state.catalog,
  }),
}));

let root: Root | undefined;

function mount(path: string): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  act(() => {
    root = createRoot(container);
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/agents" element={<CapabilityCatalogPage />} />
          <Route path="/agents/compare" element={<CapabilityCatalogPage />} />
          <Route
            path="/agents/profiles/:profileId"
            element={<CapabilityCatalogPage />}
          />
          <Route
            path="/agents/roles/:roleId"
            element={<CapabilityCatalogPage />}
          />
        </Routes>
      </MemoryRouter>,
    );
  });
  return container;
}

function click(element: Element) {
  return act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

beforeAll(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  state.mobile = false;
});

function rolePage(container: HTMLElement): HTMLElement {
  const node = container.querySelector('[data-testid="role-page"]');
  if (!(node instanceof HTMLElement)) {
    throw new Error("missing role page");
  }
  return node;
}

function profilePage(container: HTMLElement): HTMLElement {
  const node = container.querySelector('[data-testid="profile-page"]');
  if (!(node instanceof HTMLElement)) {
    throw new Error("missing profile page");
  }
  return node;
}

function expandWorkspaceProfile(container: HTMLElement) {
  const toggle = container.querySelector(
    '[data-testid="catalog-group-toggle-workspace"]',
  );
  if (!toggle) throw new Error("missing workspace toggle");
  return click(toggle);
}

describe("CapabilityCatalogPage", () => {
  it("shows the list and profile comparison together on desktop /agents and /agents/compare", async () => {
    for (const path of ["/agents", "/agents/compare"]) {
      const container = mount(path);
      const selected = container.querySelector(
        '[data-testid="catalog-entry-compare"]',
      );
      expect(selected?.getAttribute("aria-current")).toBe("true");
      expect(
        container.querySelector('[data-testid="capability-catalog-list"]'),
      ).not.toBeNull();
      const comparison = container.querySelector(
        '[data-testid="profile-comparison"]',
      );
      expect(comparison).not.toBeNull();
      expect(comparison?.textContent).toContain("Compare profiles");
      expect(comparison?.textContent).toContain(
        "What each profile grants before a role adds to it.",
      );
      expect(comparison?.textContent).toContain("Read-only");
      expect(comparison?.textContent).toContain("Workspace");
      expect(comparison?.textContent).toContain("1 role");
      expect(
        container.querySelector('[data-testid="catalog-entry-default-default"]'),
      ).toBeNull();

      await expandWorkspaceProfile(container);

      const roleRow = container.querySelector(
        '[data-testid="catalog-entry-role-issue-tracker-implementor"]',
      );
      expect(roleRow?.textContent).toContain("implementor");
      expect(roleRow?.textContent).not.toContain("issue-tracker-implementor");

      act(() => root?.unmount());
      root = undefined;
      document.body.innerHTML = "";
    }
  });

  it("shows a role's full id, profile title, and one role-body inject row", async () => {
    const container = mount("/agents/roles/issue-tracker-implementor");
    const page = rolePage(container);
    expect(page.textContent).toContain("issue-tracker-implementor");
    expect(page.textContent).toContain("Workspace");
    expect(page.textContent).toContain("Role body");
    expect(page.textContent?.match(/Role body/g)).toHaveLength(1);
    expect(page.textContent).toContain("delegate");

    const toolsFold = page.querySelector('[data-testid="role-fold-tools"]');
    if (!toolsFold) throw new Error("missing tools fold");
    await click(toolsFold);
    expect(page.textContent).toContain("agent_stack_start");

    const mcpFold = page.querySelector('[data-testid="role-fold-mcp"]');
    if (!mcpFold) throw new Error("missing mcp fold");
    await click(mcpFold);
    expect(page.textContent).toContain("playwright");

    expect(
      container
        .querySelector(
          '[data-testid="catalog-entry-role-issue-tracker-implementor"]',
        )
        ?.getAttribute("aria-current"),
    ).toBe("true");
  });

  it("opens a profile contract without a role body", () => {
    const container = mount("/agents/profiles/read-only");
    const page = profilePage(container);
    expect(page.textContent).toContain("Read-only");
    expect(page.textContent).toContain("issue_read");
    expect(page.textContent).not.toContain("Role body");
    expect(page.textContent).toContain("None");
  });

  it("uses the list, then comparison or role page with a back button, on mobile", async () => {
    state.mobile = true;
    const container = mount("/agents");
    expect(
      container.querySelector('[data-testid="capability-catalog-list"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="profile-comparison"]'),
    ).toBeNull();
    expect(container.querySelector('[data-testid="catalog-back"]')).toBeNull();

    const compare = container.querySelector(
      '[data-testid="catalog-entry-compare"]',
    );
    if (!compare) throw new Error("missing compare row");
    await click(compare);

    expect(
      container.querySelector('[data-testid="capability-catalog-list"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="profile-comparison"]'),
    ).not.toBeNull();

    const back = container.querySelector('[data-testid="catalog-back"]');
    if (!back) throw new Error("missing back button");
    await click(back);

    expect(
      container.querySelector('[data-testid="capability-catalog-list"]'),
    ).not.toBeNull();

    await expandWorkspaceProfile(container);

    const role = container.querySelector(
      '[data-testid="catalog-entry-role-issue-tracker-implementor"]',
    );
    if (!role) throw new Error("missing role row");
    await click(role);

    expect(rolePage(container).textContent).toContain(
      "issue-tracker-implementor",
    );
  });
});
