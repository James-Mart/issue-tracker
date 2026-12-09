import { readFileSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import type {
  McpServerConfig,
  SDKCustomTool,
  SettingSource,
  ToolName,
} from "@cursor/sdk";
import type { SupportingDocKey } from "../issue-constants.js";
import { splitFrontmatter } from "./agent-definitions.js";
import type { AgentCapabilities } from "./agent-sdk.js";
import { IssueError } from "./errors.js";
import { readIssueOrThrow } from "./issues.js";
import { playwrightMcpServer } from "./playwright-mcp.js";
import { defaultAgentsDir, listRoleDefinitionIds } from "./role-bodies.js";
import {
  loadCapabilityManifest,
  ROLE_LAUNCH_KINDS,
  type CapabilityManifest,
  type CapabilitySet,
  type CustomToolName,
  type ManifestInjectEntry,
  type ManifestRoleEntry,
  type ResolvedCapabilitySet,
  type RoleLaunchKind,
} from "./role-manifest.js";
import { readSupportingDocBlock } from "./supporting-docs.js";

export {
  ROLE_LAUNCH_KINDS,
  type CapabilityManifest,
  type CapabilitySet,
  type CustomToolName,
  type ResolvedCapabilitySet,
  type RoleLaunchKind,
};

/** The verification stack belongs to a conversation; spawns without one omit it. */
const AGENT_STACK_TOOLS: ReadonlySet<CustomToolName> = new Set([
  "agent_stack_start",
  "agent_stack_stop",
  "agent_stack_redeploy",
]);

const MCP_SERVERS: Record<
  "playwright",
  (conversationId: string | undefined) => McpServerConfig
> = {
  playwright: playwrightMcpServer,
};

/** Document contract before a spawn filters tools or scopes MCP. */
export interface CapabilityDocumentSlice {
  settingSources: SettingSource[];
  inject: InjectRow[];
  customTools: CustomToolName[];
  builtins: string[];
  /** MCP servers the document allows. Session scoping stays in `resolveRoleRuntime`. */
  mcp: string[];
}

export interface RoleRuntimeContext {
  /**
   * A fresh create attaches the session preamble (manifest injects, declared
   * Project docs, role body); a resume rebinds everything else.
   */
  fresh: boolean;
  /** App conversation that owns the session, when one is present. */
  conversationId?: string;
  /** Project whose `supportingDocs` are injected when the role declares any. */
  projectId?: string;
}

export interface InjectRow {
  kind: "skill" | "rule" | "role";
  name: string;
  /** Absolute path of the markdown file whose body is injected. */
  path: string;
}

export type PreambleEntry =
  | InjectRow
  | {
      kind: "supportingDoc";
      text: string;
    };

export interface RoleRuntime {
  settingSources: SettingSource[];
  /** Empty on a resume: the agent already carries it from its first turn. */
  inject: PreambleEntry[];
  customTools: CustomToolName[];
  builtins: ToolName[];
  mcp: Record<string, McpServerConfig>;
}

function readManifest(agentsDir: string): CapabilityManifest {
  return loadCapabilityManifest(agentsDir, listRoleDefinitionIds(agentsDir));
}

function injectRow(agentsDir: string, row: ManifestInjectEntry): InjectRow {
  const path = resolve(agentsDir, row.path);
  const name =
    row.kind === "skill" ? basename(dirname(path)) : basename(path, ".md");
  return { kind: row.kind, name, path };
}

function manifestRoleEntry(
  manifest: CapabilityManifest,
  roleId: string,
): ManifestRoleEntry {
  if (!Object.hasOwn(manifest.roles, roleId)) {
    throw new Error(`role "${roleId}" has no capability manifest entry`);
  }
  return manifest.roles[roleId]!;
}

/** Reject roles the manifest marks as server-launched session-only. */
export function assertDelegableRole(
  roleId: string,
  agentsDir: string = defaultAgentsDir(),
): void {
  const entry = manifestRoleEntry(readManifest(agentsDir), roleId);
  if (!entry.launch.includes("delegable")) {
    throw new Error(`role "${roleId}" is launched by the server only`);
  }
}

/**
 * Resolve the capability set for a role: its profile's entries followed by its
 * extension's entries, field by field. Roleless spawns resolve the `noRole`
 * profile. A role id with no manifest entry throws; nothing falls back to an
 * unnamed set.
 */
export function resolveRoleSet(
  manifest: CapabilityManifest,
  roleId: string | undefined,
): ResolvedCapabilitySet {
  const roleEntry =
    roleId === undefined ? undefined : manifestRoleEntry(manifest, roleId);
  const base =
    manifest.profiles[roleEntry?.profile ?? manifest.noRole.profile]!;
  const {
    inject = [],
    customTools = [],
    builtins = [],
    mcp = [],
    supportingDocs = [],
  } = roleEntry?.extend ?? {};
  return {
    settingSources: [...base.settingSources],
    inject: [...base.inject, ...inject],
    customTools: [...base.customTools, ...customTools],
    builtins: [...base.builtins, ...builtins],
    mcp: [...base.mcp, ...mcp],
    supportingDocs: [...supportingDocs],
  };
}

/**
 * Render one preamble block per declared Project `supportingDocs` key, in
 * declared order. Unset keys and unreadable files yield their single-line
 * absence notice so the spawn can still proceed.
 */
export function projectDocsPreamble(
  projectId: string,
  keys: readonly SupportingDocKey[],
): string[] {
  if (keys.length === 0) return [];
  const project = readIssueOrThrow(projectId);
  if (project.kind !== "project") {
    throw new IssueError("validation", `"${projectId}" is not a project`);
  }
  return keys.map((key) =>
    readSupportingDocBlock(
      projectId,
      project.workspace,
      project.supportingDocs,
      key,
    ),
  );
}

function manifestInjectRows(
  agentsDir: string,
  capabilities: CapabilitySet,
): InjectRow[] {
  return capabilities.inject.map((row) => injectRow(agentsDir, row));
}

function roleInjectRow(agentsDir: string, role: string): InjectRow {
  return { kind: "role", name: role, path: join(agentsDir, `${role}.md`) };
}

function freshInject(
  agentsDir: string,
  capabilities: CapabilitySet,
  role: string | undefined,
): InjectRow[] {
  const rows = manifestInjectRows(agentsDir, capabilities);
  return role === undefined ? rows : [...rows, roleInjectRow(agentsDir, role)];
}

function freshPreamble(
  agentsDir: string,
  capabilities: ResolvedCapabilitySet,
  role: string | undefined,
  projectId: string | undefined,
): PreambleEntry[] {
  const docEntries: PreambleEntry[] = [];
  if (capabilities.supportingDocs.length > 0) {
    if (projectId === undefined) {
      throw new Error(
        `role "${role ?? "(no role)"}" declares supportingDocs but no projectId was provided`,
      );
    }
    for (const text of projectDocsPreamble(projectId, capabilities.supportingDocs)) {
      docEntries.push({ kind: "supportingDoc", text });
    }
  }
  return [
    ...manifestInjectRows(agentsDir, capabilities),
    ...docEntries,
    ...(role === undefined ? [] : [roleInjectRow(agentsDir, role)]),
  ];
}

function documentSlice(
  agentsDir: string,
  capabilities: CapabilitySet,
  role?: string,
): CapabilityDocumentSlice {
  return {
    settingSources: [...capabilities.settingSources],
    inject: freshInject(agentsDir, capabilities, role),
    customTools: [...capabilities.customTools],
    builtins: [...capabilities.builtins],
    mcp: [...capabilities.mcp],
  };
}

/**
 * The capability document the catalog shows: the set a session with no role
 * resolves, each profile, and one slice per role id. Custom tools are the
 * manifest allowlist. MCP is the allowed server names.
 */
export function readSpawnContracts(
  roleIds: readonly string[],
  agentsDir: string = defaultAgentsDir(),
): {
  noRole: CapabilityDocumentSlice;
  profiles: {
    id: string;
    description: string;
    slice: CapabilityDocumentSlice;
  }[];
  roles: {
    id: string;
    profileId: string;
    launch: RoleLaunchKind[];
    slice: CapabilityDocumentSlice;
  }[];
} {
  const manifest = readManifest(agentsDir);
  return {
    noRole: documentSlice(agentsDir, resolveRoleSet(manifest, undefined)),
    profiles: Object.entries(manifest.profiles).map(([id, profile]) => ({
      id,
      description: profile.description,
      slice: documentSlice(agentsDir, profile),
    })),
    roles: roleIds.map((id) => {
      const entry = manifestRoleEntry(manifest, id);
      return {
        id,
        profileId: entry.profile,
        launch: [...entry.launch],
        slice: documentSlice(agentsDir, resolveRoleSet(manifest, id), id),
      };
    }),
  };
}

/**
 * The capability contract one spawn runs with. `role` is the manifest role
 * id; omit it for roleless spawns (only Project chat and manual issue-channel
 * sessions), which resolve the `noRole` profile. Session-only manifest roles
 * omit a frontmatter model pin; delegable roles require one. Profile
 * membership comes from the manifest's role entry.
 */
export function resolveRoleRuntime(
  role: string | undefined,
  context: RoleRuntimeContext,
  agentsDir: string = defaultAgentsDir(),
): RoleRuntime {
  const manifest = readManifest(agentsDir);
  const capabilities = resolveRoleSet(manifest, role);
  const hasConversation = context.conversationId !== undefined;

  return {
    settingSources: [...capabilities.settingSources],
    inject: context.fresh
      ? freshPreamble(agentsDir, capabilities, role, context.projectId)
      : [],
    customTools: capabilities.customTools.filter(
      (name) => hasConversation || !AGENT_STACK_TOOLS.has(name),
    ),
    builtins: [...capabilities.builtins],
    mcp: Object.fromEntries(
      capabilities.mcp.map((name) => [
        name,
        MCP_SERVERS[name](context.conversationId),
      ]),
    ),
  };
}

/** The SDK options a resolved runtime configures, given its built tool map. */
export function agentCapabilities(
  runtime: RoleRuntime,
  customTools: Record<string, SDKCustomTool>,
): AgentCapabilities {
  return {
    settingSources: runtime.settingSources,
    customTools,
    builtins: runtime.builtins,
    mcp: runtime.mcp,
  };
}

function injectBody(row: InjectRow): string {
  const source = readFileSync(row.path, "utf8");
  // Rule includes carry no frontmatter; skills and role files do.
  if (!source.startsWith("---")) return source.trim();
  const parsed = splitFrontmatter(source);
  if (!parsed) {
    throw new Error(`${row.path}: failed to parse frontmatter`);
  }
  return parsed.prompt.trim();
}

function preambleBlock(entry: PreambleEntry): string {
  if (entry.kind === "supportingDoc") return entry.text;
  return injectBody(entry);
}

/** Prefix the task message with the preamble a fresh create attaches. */
export function withInject(
  inject: readonly PreambleEntry[],
  message: string,
): string {
  return [...inject.map(preambleBlock), message].join("\n\n");
}
