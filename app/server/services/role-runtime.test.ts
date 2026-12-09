import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { splitFrontmatter } from "./agent-definitions.js";
import { defaultAgentsDir } from "./role-bodies.js";

describe("capability manifest", () => {
  it("maps read-only roles to no-write profiles and general to chat", () => {
    const agentsDir = defaultAgentsDir();
    const manifest = JSON.parse(
      readFileSync(join(agentsDir, "capabilities.json"), "utf8"),
    ) as {
      profiles: Record<string, { description: string; customTools: string[] }>;
      roles: Record<string, { profile: string }>;
    };
    const readOnlyRoles = readdirSync(agentsDir)
      .filter((entry) => entry.endsWith(".md") && !entry.startsWith("_"))
      .filter(
        (entry) =>
          splitFrontmatter(readFileSync(join(agentsDir, entry), "utf8"))
            ?.frontmatter.readonly === true,
      )
      .map((entry) => entry.slice(0, -".md".length));
    expect(readOnlyRoles.length).toBeGreaterThan(0);

    const roleProfileOverrides: Record<string, string> = {
      "issue-tracker-code-reviewer": "code-reviewer",
      "issue-tracker-review-lead": "liaison",
      "issue-tracker-general": "chat",
    };
    expect(manifest.roles).toEqual(
      Object.fromEntries([
        ...readOnlyRoles.map((role) => [role, { profile: "read-only" }]),
        ...Object.entries(roleProfileOverrides).map(([role, profile]) => [
          role,
          { profile },
        ]),
      ]),
    );
    const readOnly = manifest.profiles["read-only"]!;
    const codeReviewer = manifest.profiles["code-reviewer"]!;
    const liaison = manifest.profiles.liaison!;
    expect(codeReviewer).toEqual({
      ...readOnly,
      description: codeReviewer.description,
      customTools: [...readOnly.customTools, "review_finding"],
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
