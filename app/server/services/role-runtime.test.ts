import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { defaultAgentsDir, listRoleDefinitionIds } from "./role-bodies.js";

describe("capability manifest", () => {
  it("gives every role definition an entry on a named profile", () => {
    const agentsDir = defaultAgentsDir();
    const manifest = JSON.parse(
      readFileSync(join(agentsDir, "capabilities.json"), "utf8"),
    ) as {
      profiles: Record<string, { description: string; customTools: string[] }>;
      roles: Record<
        string,
        { profile: string; extend?: { customTools?: string[] } }
      >;
    };

    expect(new Set(Object.keys(manifest.roles))).toEqual(
      new Set(listRoleDefinitionIds(agentsDir)),
    );
    for (const entry of Object.values(manifest.roles)) {
      expect(Object.keys(manifest.profiles)).toContain(entry.profile);
    }

    const liaison = manifest.profiles.liaison!;
    expect(manifest.roles["issue-tracker-code-reviewer"]).toEqual({
      profile: "read-only",
      extend: { customTools: ["review_finding"] },
    });
    expect(liaison).toEqual({
      description: liaison.description,
      settingSources: [],
      inject: [{ kind: "rule", path: "_issue-tracker-ikigai.md" }],
      customTools: ["delegate"],
      builtins: ["read", "get_mcp_tools_tool_call", "mcp_tool_call"],
      mcp: [],
    });
  });
});
