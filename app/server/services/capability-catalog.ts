import { dirname, join, relative, resolve } from "path";
import type { SettingSource } from "@cursor/sdk";
import { ABILITIES, type Ability } from "../capability-abilities.js";
import type { SupportingDocKey } from "../issue-constants.js";
import {
  defaultAgentsDir,
  listRoleDefinitionIds,
  loadRoleDescription,
} from "./role-bodies.js";
import {
  loadCapabilityManifest,
  type CapabilitySet,
  type CustomToolName,
  type ManifestInjectEntry,
  type RoleLaunchKind,
} from "./role-manifest.js";

export { ABILITIES, type Ability };

const ROLE_TITLE_PREFIX = "issue-tracker-";

export interface CatalogInjectEntry {
  kind: "rule" | "skill";
  /** Plugin-relative path of the injected file. */
  path: string;
}

export interface CatalogCapabilitySet {
  settingSources: SettingSource[];
  inject: CatalogInjectEntry[];
  customTools: CustomToolName[];
  builtins: string[];
  mcp: string[];
}

export interface CatalogRoleExtension extends CatalogCapabilitySet {
  supportingDocs: SupportingDocKey[];
}

export interface CatalogEffectiveEntry {
  kind:
    | "rule"
    | "skill"
    | "roleBody"
    | "customTool"
    | "builtin"
    | "mcp"
    | "supportingDoc";
  value: string;
  source: "profile" | "extension" | "role";
}

export interface CatalogProfile {
  id: string;
  title: string;
  description: string;
  abilities: Ability[];
  set: CatalogCapabilitySet;
  roleIds: string[];
}

export interface CatalogRole {
  id: string;
  title: string;
  description: string;
  profileId: string;
  launch: RoleLaunchKind[];
  extension: CatalogRoleExtension;
  effective: CatalogEffectiveEntry[];
  abilities: Ability[];
  addedAbilities: Ability[];
  additionCount: number;
}

export interface CapabilityCatalog {
  profiles: CatalogProfile[];
  roles: CatalogRole[];
}

const ABILITY_RULES: ReadonlyArray<{
  ability: Ability;
  matches: (
    set: Pick<CatalogCapabilitySet, "builtins" | "customTools" | "mcp">,
  ) => boolean;
}> = [
  { ability: "editFiles", matches: (set) => set.builtins.includes("edit") },
  { ability: "runCommands", matches: (set) => set.builtins.includes("shell") },
  {
    ability: "delegate",
    matches: (set) => set.customTools.includes("delegate"),
  },
  {
    ability: "verificationStack",
    matches: (set) => set.customTools.includes("agent_stack_start"),
  },
  { ability: "driveBrowser", matches: (set) => set.mcp.includes("playwright") },
  {
    ability: "searchWeb",
    matches: (set) =>
      set.builtins.includes("webSearch") || set.builtins.includes("webFetch"),
  },
];

/** Derive plain-language abilities from a capability set, in canonical order. */
export function deriveAbilities(
  set: Pick<CatalogCapabilitySet, "builtins" | "customTools" | "mcp">,
): Ability[] {
  return ABILITY_RULES.filter((rule) => rule.matches(set)).map(
    (rule) => rule.ability,
  );
}

export function roleCatalogTitle(roleId: string): string {
  return roleId.startsWith(ROLE_TITLE_PREFIX)
    ? roleId.slice(ROLE_TITLE_PREFIX.length)
    : roleId;
}

export function profileCatalogTitle(profileId: string): string {
  return profileId.length > 0
    ? `${profileId[0]!.toUpperCase()}${profileId.slice(1)}`
    : profileId;
}

function displayPath(agentsDir: string, absolutePath: string): string {
  return relative(dirname(agentsDir), absolutePath).replaceAll("\\", "/");
}

function catalogInjectRows(
  agentsDir: string,
  rows: readonly ManifestInjectEntry[],
): CatalogInjectEntry[] {
  return rows.map((row) => ({
    kind: row.kind,
    path: displayPath(agentsDir, resolve(agentsDir, row.path)),
  }));
}

function catalogSet(
  agentsDir: string,
  capabilities: CapabilitySet,
): CatalogCapabilitySet {
  return {
    settingSources: [...capabilities.settingSources],
    inject: catalogInjectRows(agentsDir, capabilities.inject),
    customTools: [...capabilities.customTools],
    builtins: [...capabilities.builtins],
    mcp: [...capabilities.mcp],
  };
}

function mapSourced(
  kind: Exclude<CatalogEffectiveEntry["kind"], "rule" | "skill" | "roleBody">,
  values: readonly string[],
  source: "profile" | "extension",
): CatalogEffectiveEntry[] {
  return values.map((value) => ({ kind, value, source }));
}

function buildEffectiveEntries(
  profileSet: CatalogCapabilitySet,
  extension: CatalogRoleExtension,
  roleBodyPath: string,
): CatalogEffectiveEntry[] {
  const stringSlices: ReadonlyArray<
    [
      Exclude<CatalogEffectiveEntry["kind"], "rule" | "skill" | "roleBody">,
      readonly string[],
      "profile" | "extension",
    ]
  > = [
    ["customTool", profileSet.customTools, "profile"],
    ["customTool", extension.customTools, "extension"],
    ["builtin", profileSet.builtins, "profile"],
    ["builtin", extension.builtins, "extension"],
    ["mcp", profileSet.mcp, "profile"],
    ["mcp", extension.mcp, "extension"],
    ["supportingDoc", extension.supportingDocs, "extension"],
  ];

  return [
    ...profileSet.inject.map((row) => ({
      kind: row.kind,
      value: row.path,
      source: "profile" as const,
    })),
    ...extension.inject.map((row) => ({
      kind: row.kind,
      value: row.path,
      source: "extension" as const,
    })),
    { kind: "roleBody" as const, value: roleBodyPath, source: "role" as const },
    ...stringSlices.flatMap(([kind, values, source]) =>
      mapSourced(kind, values, source),
    ),
  ];
}

function compareRolesInIndexOrder(a: CatalogRole, b: CatalogRole): number {
  const aSession = a.launch.includes("session") ? 1 : 0;
  const bSession = b.launch.includes("session") ? 1 : 0;
  if (aSession !== bSession) return aSession - bSession;
  return a.title.localeCompare(b.title);
}

/** Read-only catalog of every manifest profile and role. */
export function readCapabilityCatalog(
  agentsDir: string = defaultAgentsDir(),
): CapabilityCatalog {
  const roleIds = listRoleDefinitionIds(agentsDir);
  const manifest = loadCapabilityManifest(agentsDir, roleIds);

  const profileSets = new Map<string, CatalogCapabilitySet>();
  const profileAbilities = new Map<string, Ability[]>();
  const profiles: CatalogProfile[] = [];

  for (const [id, profile] of Object.entries(manifest.profiles)) {
    const set = catalogSet(agentsDir, profile);
    const abilities = deriveAbilities(set);
    profileSets.set(id, set);
    profileAbilities.set(id, abilities);
    profiles.push({
      id,
      title: profileCatalogTitle(id),
      description: profile.description,
      abilities,
      set,
      roleIds: [],
    });
  }

  const roles: CatalogRole[] = roleIds.map((id) => {
    const entry = manifest.roles[id]!;
    const profileSet = profileSets.get(entry.profile)!;
    const baseAbilities = new Set(profileAbilities.get(entry.profile)!);
    const extend = entry.extend;
    const extension: CatalogRoleExtension = {
      settingSources: [],
      inject: catalogInjectRows(agentsDir, extend?.inject ?? []),
      customTools: [...(extend?.customTools ?? [])],
      builtins: [...(extend?.builtins ?? [])],
      mcp: [...(extend?.mcp ?? [])],
      supportingDocs: [...(extend?.supportingDocs ?? [])],
    };
    const roleBodyPath = displayPath(agentsDir, join(agentsDir, `${id}.md`));
    const effective = buildEffectiveEntries(
      profileSet,
      extension,
      roleBodyPath,
    );
    const abilities = deriveAbilities({
      customTools: [...profileSet.customTools, ...extension.customTools],
      builtins: [...profileSet.builtins, ...extension.builtins],
      mcp: [...profileSet.mcp, ...extension.mcp],
    });
    const addedAbilities = abilities.filter(
      (ability) => !baseAbilities.has(ability),
    );
    const additionCount =
      extension.inject.length +
      extension.customTools.length +
      extension.builtins.length +
      extension.mcp.length +
      extension.supportingDocs.length;

    return {
      id,
      title: roleCatalogTitle(id),
      description: loadRoleDescription(id, agentsDir) ?? "",
      profileId: entry.profile,
      launch: [...entry.launch],
      extension,
      effective,
      abilities,
      addedAbilities,
      additionCount,
    };
  });

  const rolesByProfile = new Map<string, CatalogRole[]>();
  for (const role of roles) {
    const list = rolesByProfile.get(role.profileId);
    if (list) {
      list.push(role);
    } else {
      rolesByProfile.set(role.profileId, [role]);
    }
  }
  for (const profile of profiles) {
    const group = rolesByProfile.get(profile.id) ?? [];
    group.sort(compareRolesInIndexOrder);
    profile.roleIds = group.map((role) => role.id);
  }

  return { profiles, roles };
}
