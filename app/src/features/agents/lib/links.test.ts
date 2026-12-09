import { describe, expect, it } from "vitest";
import {
  agentsCatalogComparePath,
  agentsCatalogEntryPath,
  agentsCatalogProfilePath,
  agentsCatalogRolePath,
  isAgentsCatalogPath,
  isChatAreaPath,
} from "./links";

describe("agents catalog paths", () => {
  it("keeps chat and the catalog on separate paths", () => {
    expect(isChatAreaPath("/chat")).toBe(true);
    expect(isChatAreaPath("/chat/abc")).toBe(true);
    expect(isChatAreaPath("/agents")).toBe(false);
    expect(isChatAreaPath("/agents/roles/issue-tracker-research")).toBe(false);
    expect(isAgentsCatalogPath("/agents")).toBe(true);
    expect(isAgentsCatalogPath("/agents/compare")).toBe(true);
    expect(isAgentsCatalogPath("/chat")).toBe(false);
  });

  it("builds catalog entry paths from the agents prefix", () => {
    expect(agentsCatalogComparePath()).toBe("/agents/compare");
    expect(agentsCatalogProfilePath("read-only")).toBe(
      "/agents/profiles/read-only",
    );
    expect(agentsCatalogRolePath("issue-tracker-implementor")).toBe(
      "/agents/roles/issue-tracker-implementor",
    );
    expect(
      agentsCatalogEntryPath({ kind: "profile", id: "read-only" }),
    ).toBe(agentsCatalogProfilePath("read-only"));
    expect(
      agentsCatalogEntryPath({
        kind: "role",
        id: "issue-tracker-implementor",
      }),
    ).toBe(agentsCatalogRolePath("issue-tracker-implementor"));
  });
});
