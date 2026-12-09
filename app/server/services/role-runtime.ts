import { readFileSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import type {
  McpServerConfig,
  SDKCustomTool,
  SettingSource,
  ToolName,
} from "@cursor/sdk";
import { z } from "zod";
import {
  SUPPORTING_DOC_KEYS,
  type SupportingDocKey,
} from "../issue-constants.js";
import { splitFrontmatter } from "./agent-definitions.js";
import type { AgentCapabilities } from "./agent-sdk.js";
import { IssueError } from "./errors.js";
import { readIssueOrThrow } from "./issues.js";
import { playwrightMcpServer } from "./playwright-mcp.js";
import { defaultAgentsDir, listSpawnableRoleIds } from "./role-bodies.js";
import { readSupportingDocBlock } from "./supporting-docs.js";

const MANIFEST_FILE = "capabilities.json";

const CUSTOM_TOOL_NAMES = [
  "delegate",
  "delegations",
  "file_cursor_sdk_bug",
  "agent_stack_start",
  "agent_stack_stop",
  "agent_stack_redeploy",
  "issue_read",
  "git_read",
  "review_finding",
] as const;

export type CustomToolName = (typeof CUSTOM_TOOL_NAMES)[number];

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

const settingSourceSchema = z.enum([
  "project",
  "user",
  "team",
  "mdm",
  "plugins",
  "all",
]) satisfies z.ZodType<SettingSource>;

const capabilitiesSchema = z.strictObject({
  settingSources: z.array(settingSourceSchema),
  inject: z.array(
    z.strictObject({
      kind: z.enum(["skill", "rule"]),
      path: z.string().min(1),
    }),
  ),
  customTools: z.array(z.enum(CUSTOM_TOOL_NAMES)),
  builtins: z.array(z.string().min(1)),
  mcp: z.array(z.enum(["playwright"])),
});

const supportingDocKeySchema = z.enum(SUPPORTING_DOC_KEYS);

const profileSchema = capabilitiesSchema
  .extend({
    description: z.string().optional(),
  })
  .strict();

const extendSchema = capabilitiesSchema
  .pick({
    inject: true,
    customTools: true,
    builtins: true,
    mcp: true,
  })
  .extend({
    supportingDocs: z.array(supportingDocKeySchema),
  })
  .partial()
  .strict();

const roleEntrySchema = z.strictObject({
  profile: z.string(),
  extend: extendSchema.optional(),
});

const noRoleEntrySchema = z.strictObject({
  profile: z.string(),
});

const manifestSchema = z.strictObject({
  noRole: noRoleEntrySchema,
  profiles: z.record(z.string(), profileSchema),
  roles: z.record(z.string(), roleEntrySchema),
});

export type CapabilitySet = z.infer<typeof capabilitiesSchema>;
type ManifestInjectEntry = CapabilitySet["inject"][number];
type RoleExtension = z.infer<typeof extendSchema>;
type ManifestRoleEntry = z.infer<typeof roleEntrySchema>;
type ManifestNoRoleEntry = z.infer<typeof noRoleEntrySchema>;

export interface ResolvedCapabilitySet extends CapabilitySet {
  supportingDocs: SupportingDocKey[];
}

interface ManifestProfile extends CapabilitySet {
  description: string;
}

export interface CapabilityManifest {
  noRole: ManifestNoRoleEntry;
  profiles: Record<string, ManifestProfile>;
  roles: Record<string, ManifestRoleEntry>;
}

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

function assertDisjointExtensionEntries<T>(
  manifestPath: string,
  role: string,
  field: string,
  profileId: string,
  granted: readonly T[],
  added: readonly T[] | undefined,
  key: (item: T) => string,
  label: (item: T) => string,
): void {
  if (!added) return;
  const grantedKeys = new Set(granted.map(key));
  const seenKeys = new Set<string>();
  for (const item of added) {
    const itemKey = key(item);
    if (grantedKeys.has(itemKey)) {
      throw new Error(
        `${manifestPath}: role "${role}": extend.${field} "${label(item)}" is already granted by profile "${profileId}"`,
      );
    }
    if (seenKeys.has(itemKey)) {
      throw new Error(
        `${manifestPath}: role "${role}": duplicate extend.${field} "${label(item)}"`,
      );
    }
    seenKeys.add(itemKey);
  }
}

function validateRoleExtension(
  manifestPath: string,
  agentsDir: string,
  role: string,
  profileId: string,
  profile: ManifestProfile,
  extend: RoleExtension,
): void {
  assertDisjointExtensionEntries(
    manifestPath,
    role,
    "inject",
    profileId,
    profile.inject,
    extend.inject,
    (row) => resolve(agentsDir, row.path),
    (row) => row.path,
  );
  const identity = (item: string) => item;
  const stringFields = [
    ["customTools", profile.customTools, extend.customTools],
    ["builtins", profile.builtins, extend.builtins],
    ["mcp", profile.mcp, extend.mcp],
    ["supportingDocs", [], extend.supportingDocs],
  ] as const;
  for (const [field, granted, added] of stringFields) {
    assertDisjointExtensionEntries(
      manifestPath,
      role,
      field,
      profileId,
      granted,
      added,
      identity,
      identity,
    );
  }
}

function loadCapabilityManifest(agentsDir: string): CapabilityManifest {
  const path = join(agentsDir, MANIFEST_FILE);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`${path}: unreadable capability manifest`, { cause: err });
  }
  const result = manifestSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`${path}: ${z.prettifyError(result.error)}`);
  }
  const raw = result.data;
  const profiles: Record<string, ManifestProfile> = {};
  for (const [profileId, profile] of Object.entries(raw.profiles)) {
    const rawDescription = profile.description;
    if (rawDescription === undefined || rawDescription.trim().length === 0) {
      throw new Error(`${path}: profile "${profileId}" has no description`);
    }
    if (/[\r\n]/.test(rawDescription)) {
      throw new Error(
        `${path}: profile "${profileId}" description must be one line`,
      );
    }
    profiles[profileId] = {
      ...profile,
      description: rawDescription.trim(),
    };
  }
  if (!Object.hasOwn(profiles, raw.noRole.profile)) {
    throw new Error(
      `${path}: noRole names unknown profile "${raw.noRole.profile}"`,
    );
  }
  const definitionsWithoutEntry = new Set(listSpawnableRoleIds(agentsDir));
  for (const [role, entry] of Object.entries(raw.roles)) {
    if (!definitionsWithoutEntry.delete(role)) {
      throw new Error(`${path}: "${role}" matches no spawnable role`);
    }
    if (!Object.hasOwn(profiles, entry.profile)) {
      throw new Error(`${path}: "${role}" names unknown profile "${entry.profile}"`);
    }
    if (entry.extend) {
      validateRoleExtension(
        path,
        agentsDir,
        role,
        entry.profile,
        profiles[entry.profile]!,
        entry.extend,
      );
    }
  }
  const [definitionWithoutEntry] = definitionsWithoutEntry;
  if (definitionWithoutEntry !== undefined) {
    throw new Error(
      `${path}: role definition ${join(agentsDir, `${definitionWithoutEntry}.md`)} has no manifest entry`,
    );
  }
  return {
    noRole: raw.noRole,
    profiles,
    roles: raw.roles,
  };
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
 * resolves, each profile, and one slice per spawnable role id. Custom tools
 * are the manifest allowlist. MCP is the allowed server names.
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
    slice: CapabilityDocumentSlice;
  }[];
} {
  const manifest = loadCapabilityManifest(agentsDir);
  return {
    noRole: documentSlice(agentsDir, resolveRoleSet(manifest, undefined)),
    profiles: Object.entries(manifest.profiles).map(([id, profile]) => ({
      id,
      description: profile.description,
      slice: documentSlice(agentsDir, profile),
    })),
    roles: roleIds.map((id) => ({
      id,
      profileId: manifestRoleEntry(manifest, id).profile,
      slice: documentSlice(agentsDir, resolveRoleSet(manifest, id), id),
    })),
  };
}

/**
 * The capability contract one spawn runs with. `role` is the spawnable role
 * id; omit it for spawns with no role (Project chat, manual issue-channel
 * sessions, and server-launched sessions that carry no role), which resolve
 * the `noRole` profile. The role file keeps only the model pin; profile
 * membership comes from the manifest's role entry.
 */
export function resolveRoleRuntime(
  role: string | undefined,
  context: RoleRuntimeContext,
  agentsDir: string = defaultAgentsDir(),
): RoleRuntime {
  const manifest = loadCapabilityManifest(agentsDir);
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
