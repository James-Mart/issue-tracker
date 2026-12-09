import { readFileSync } from "fs";
import { join, resolve } from "path";
import type { SettingSource } from "@cursor/sdk";
import { z } from "zod";
import {
  SUPPORTING_DOC_KEYS,
  type SupportingDocKey,
} from "../issue-constants.js";

export const MANIFEST_FILE = "capabilities.json";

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

export const ROLE_LAUNCH_KINDS = ["delegable", "session"] as const;

export type RoleLaunchKind = (typeof ROLE_LAUNCH_KINDS)[number];

const DEFAULT_ROLE_LAUNCH: readonly RoleLaunchKind[] = ["delegable"];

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

const launchKindSchema = z.enum(ROLE_LAUNCH_KINDS);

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
  launch: z.array(launchKindSchema).min(1).optional(),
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
export type ManifestInjectEntry = CapabilitySet["inject"][number];
export type RoleExtension = z.infer<typeof extendSchema>;
export type ManifestNoRoleEntry = z.infer<typeof noRoleEntrySchema>;

export interface ManifestRoleEntry {
  profile: string;
  launch: RoleLaunchKind[];
  extend?: RoleExtension;
}

export interface ManifestProfile extends CapabilitySet {
  description: string;
}

export interface CapabilityManifest {
  noRole: ManifestNoRoleEntry;
  profiles: Record<string, ManifestProfile>;
  roles: Record<string, ManifestRoleEntry>;
}

export interface ResolvedCapabilitySet extends CapabilitySet {
  supportingDocs: SupportingDocKey[];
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

function normalizeRoleLaunch(
  manifestPath: string,
  role: string,
  launch: readonly RoleLaunchKind[] | undefined,
): RoleLaunchKind[] {
  if (launch === undefined) return [...DEFAULT_ROLE_LAUNCH];
  const seen = new Set<RoleLaunchKind>();
  for (const kind of launch) {
    if (seen.has(kind)) {
      throw new Error(
        `${manifestPath}: role "${role}": duplicate launch kind "${kind}"`,
      );
    }
    seen.add(kind);
  }
  return [...launch];
}

/** Parse and validate `capabilities.json` against the role definitions on disk. */
export function loadCapabilityManifest(
  agentsDir: string,
  roleDefinitionIds: readonly string[],
): CapabilityManifest {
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
  const definitionsWithoutEntry = new Set(roleDefinitionIds);
  const roles: Record<string, ManifestRoleEntry> = {};
  for (const [role, entry] of Object.entries(raw.roles)) {
    if (!definitionsWithoutEntry.delete(role)) {
      throw new Error(`${path}: "${role}" matches no role definition`);
    }
    if (!Object.hasOwn(profiles, entry.profile)) {
      throw new Error(
        `${path}: "${role}" names unknown profile "${entry.profile}"`,
      );
    }
    const launch = normalizeRoleLaunch(path, role, entry.launch);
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
    roles[role] = {
      profile: entry.profile,
      launch,
      ...(entry.extend ? { extend: entry.extend } : {}),
    };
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
    roles,
  };
}
