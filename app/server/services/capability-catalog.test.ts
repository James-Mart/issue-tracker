import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ABILITIES,
  readCapabilityCatalog,
} from "./capability-catalog.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeRole(
  agentsDir: string,
  roleId: string,
  description: string,
): void {
  writeFileSync(
    join(agentsDir, `${roleId}.md`),
    `---\nname: ${roleId}\ndescription: ${description}\nmodel: cursor-grok-4.7\n---\n\nBody\n`,
  );
}

describe("readCapabilityCatalog", () => {
  it("builds profiles in manifest order, derives titles and abilities, and layers role extensions", () => {
    const root = mkdtempSync(join(tmpdir(), "capability-catalog-"));
    dirs.push(root);
    const agentsDir = join(root, "agents");
    mkdirSync(agentsDir);
    mkdirSync(join(root, "skills", "issue-tracker"), { recursive: true });
    writeFileSync(
      join(root, "skills", "issue-tracker", "SKILL.md"),
      "# skill\n",
    );
    writeFileSync(join(agentsDir, "_issue-tracker-cli.md"), "# cli\n");
    writeFileSync(join(agentsDir, "_issue-tracker-extra.md"), "# extra\n");
    writeRole(agentsDir, "issue-tracker-implementor", "Implements one Task.");
    writeRole(agentsDir, "issue-tracker-research", "Answers one question.");
    writeRole(agentsDir, "issue-tracker-planner", "Plans an Effort.");
    writeRole(agentsDir, "issue-tracker-decomposer", "Decomposes a plan.");
    writeRole(agentsDir, "custom-role", "A role outside the shared prefix.");
    writeFileSync(join(agentsDir, "_not-a-role.md"), "# skip\n");
    writeFileSync(
      join(agentsDir, "capabilities.json"),
      JSON.stringify({
        noRole: { profile: "chat" },
        profiles: {
          "read-only": {
            description: "Reads files and tracker without writing.",
            settingSources: [],
            inject: [{ kind: "rule", path: "_issue-tracker-cli.md" }],
            customTools: ["issue_read", "git_read"],
            builtins: ["read", "grep"],
            mcp: [],
          },
          audit: {
            description: "Reads git history under project settings.",
            settingSources: ["project"],
            inject: [{ kind: "rule", path: "_issue-tracker-cli.md" }],
            customTools: ["git_read"],
            builtins: ["read", "shell"],
            mcp: [],
          },
          chat: {
            description: "General chat agent.",
            settingSources: [],
            inject: [
              { kind: "skill", path: "../skills/issue-tracker/SKILL.md" },
              { kind: "rule", path: "_issue-tracker-cli.md" },
            ],
            customTools: ["delegate", "agent_stack_start"],
            builtins: ["read", "edit", "shell", "webFetch"],
            mcp: ["playwright"],
          },
        },
        roles: {
          "issue-tracker-implementor": {
            profile: "audit",
            extend: {
              inject: [{ kind: "rule", path: "_issue-tracker-extra.md" }],
              customTools: ["delegate"],
              builtins: ["edit"],
              mcp: ["playwright"],
              supportingDocs: ["vision", "codingStandards"],
            },
          },
          "issue-tracker-research": { profile: "read-only" },
          "issue-tracker-planner": {
            profile: "audit",
            launch: ["delegable", "session"],
          },
          "issue-tracker-decomposer": {
            profile: "audit",
            launch: ["session"],
          },
          "custom-role": { profile: "audit" },
        },
      }),
    );

    const catalog = readCapabilityCatalog(agentsDir);

    expect("sharedDefault" in catalog).toBe(false);
    expect(catalog.profiles.map((profile) => profile.id)).toEqual([
      "read-only",
      "audit",
      "chat",
    ]);
    expect(catalog.profiles.map((profile) => profile.title)).toEqual([
      "Read-only",
      "Audit",
      "Chat",
    ]);
    expect(catalog.profiles[0]!.abilities).toEqual([]);
    expect(catalog.profiles[1]!.abilities).toEqual(["runCommands"]);
    expect(catalog.profiles[2]!.abilities).toEqual([...ABILITIES]);
    expect(catalog.profiles[2]!.set.inject).toEqual([
      { kind: "skill", path: "skills/issue-tracker/SKILL.md" },
      { kind: "rule", path: "agents/_issue-tracker-cli.md" },
    ]);

    // Non-session roles come first alphabetically by short name, then session roles
    // (including dual delegable+session) alphabetically by short name.
    expect(catalog.profiles[1]!.roleIds).toEqual([
      "custom-role",
      "issue-tracker-implementor",
      "issue-tracker-decomposer",
      "issue-tracker-planner",
    ]);

    const implementor = catalog.roles.find(
      (role) => role.id === "issue-tracker-implementor",
    )!;
    expect(implementor.title).toBe("implementor");
    expect(implementor.profileId).toBe("audit");
    expect(implementor.description).toBe("Implements one Task.");
    expect(implementor.launch).toEqual(["delegable"]);
    expect(implementor.extension).toEqual({
      settingSources: [],
      inject: [{ kind: "rule", path: "agents/_issue-tracker-extra.md" }],
      customTools: ["delegate"],
      builtins: ["edit"],
      mcp: ["playwright"],
      supportingDocs: ["vision", "codingStandards"],
    });
    expect(implementor.abilities).toEqual([
      "editFiles",
      "runCommands",
      "delegate",
      "driveBrowser",
    ]);
    expect(implementor.addedAbilities).toEqual([
      "editFiles",
      "delegate",
      "driveBrowser",
    ]);
    // 1 inject + 1 customTool + 1 builtin + 1 mcp + 2 supportingDocs = 6 (role body excluded)
    expect(implementor.additionCount).toBe(6);
    expect(implementor.effective).toEqual([
      {
        kind: "rule",
        value: "agents/_issue-tracker-cli.md",
        source: "profile",
      },
      {
        kind: "rule",
        value: "agents/_issue-tracker-extra.md",
        source: "extension",
      },
      {
        kind: "roleBody",
        value: "agents/issue-tracker-implementor.md",
        source: "role",
      },
      { kind: "customTool", value: "git_read", source: "profile" },
      { kind: "customTool", value: "delegate", source: "extension" },
      { kind: "builtin", value: "read", source: "profile" },
      { kind: "builtin", value: "shell", source: "profile" },
      { kind: "builtin", value: "edit", source: "extension" },
      { kind: "mcp", value: "playwright", source: "extension" },
      { kind: "supportingDoc", value: "vision", source: "extension" },
      { kind: "supportingDoc", value: "codingStandards", source: "extension" },
    ]);

    const research = catalog.roles.find(
      (role) => role.id === "issue-tracker-research",
    )!;
    expect(research.additionCount).toBe(0);
    expect(research.abilities).toEqual([]);
    expect(research.addedAbilities).toEqual([]);
    expect(research.effective.filter((row) => row.kind === "roleBody")).toEqual([
      {
        kind: "roleBody",
        value: "agents/issue-tracker-research.md",
        source: "role",
      },
    ]);
  });

  it("matches the outline's profile roster and ability table on the live manifest", () => {
    const catalog = readCapabilityCatalog();

    expect(catalog.profiles.map((profile) => profile.id)).toEqual([
      "read-only",
      "liaison",
      "shell",
      "coordinator",
      "workspace",
      "chat",
    ]);
    expect(catalog.profiles.map((profile) => profile.title)).toEqual([
      "Read-only",
      "Liaison",
      "Shell",
      "Coordinator",
      "Workspace",
      "Chat",
    ]);

    const abilitiesByProfile = Object.fromEntries(
      catalog.profiles.map((profile) => [profile.id, profile.abilities]),
    );
    expect(abilitiesByProfile).toEqual({
      "read-only": [],
      liaison: ["delegate"],
      shell: ["runCommands"],
      coordinator: ["runCommands", "delegate"],
      workspace: [
        "editFiles",
        "runCommands",
        "verificationStack",
        "driveBrowser",
      ],
      chat: [
        "editFiles",
        "runCommands",
        "delegate",
        "verificationStack",
        "driveBrowser",
        "searchWeb",
      ],
    });

    const groupedRoleIds = catalog.profiles.flatMap((profile) => profile.roleIds);
    expect(groupedRoleIds).toHaveLength(catalog.roles.length);
    expect(new Set(groupedRoleIds)).toEqual(
      new Set(catalog.roles.map((role) => role.id)),
    );
  });
});
