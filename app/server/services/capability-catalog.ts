import { dirname, relative } from "path";
import {
  defaultAgentsDir,
  listRoleDefinitionIds,
  loadRoleDescription,
} from "./role-bodies.js";
import {
  readSpawnContracts,
  type CapabilityDocumentSlice,
  type RoleLaunchKind,
} from "./role-runtime.js";

const ROLE_TITLE_PREFIX = "issue-tracker-";

export interface CatalogInjectRow {
  kind: "skill" | "rule" | "role";
  /** Plugin-relative path of the injected file. */
  path: string;
}

export interface CatalogContract {
  settingSources: string[];
  inject: CatalogInjectRow[];
  customTools: string[];
  builtins: string[];
  mcp: string[];
}

export interface CatalogEntry {
  id: string;
  kind: "default" | "profile" | "role";
  title: string;
  /** Full spawnable role id. Present on role entries. */
  roleId?: string;
  /** Manifest profile id. Present on role entries. */
  profileId?: string;
  /** Profile the role uses, titled for the catalog. Present on role entries. */
  profileTitle?: string;
  /** How the role may be launched. Present on role entries. */
  launch?: RoleLaunchKind[];
  description?: string;
  contract: CatalogContract;
}

export interface CapabilityCatalog {
  /** The set a session with no role resolves. */
  sharedDefault: CatalogEntry;
  profiles: CatalogEntry[];
  roles: CatalogEntry[];
}

export function roleCatalogTitle(roleId: string): string {
  return roleId.startsWith(ROLE_TITLE_PREFIX)
    ? roleId.slice(ROLE_TITLE_PREFIX.length)
    : roleId;
}

const PROFILE_CATALOG_TITLES: Record<string, string> = {
  "read-only": "Read-only profile",
  liaison: "Liaison profile",
  shell: "Shell profile",
  coordinator: "Coordinator profile",
  workspace: "Workspace profile",
  chat: "Chat profile",
};

export function profileCatalogTitle(profileId: string): string {
  return PROFILE_CATALOG_TITLES[profileId] ?? profileId;
}

function displayPath(agentsDir: string, absolutePath: string): string {
  return relative(dirname(agentsDir), absolutePath).split("\\").join("/");
}

function catalogContract(
  agentsDir: string,
  slice: CapabilityDocumentSlice,
): CatalogContract {
  return {
    settingSources: slice.settingSources,
    inject: slice.inject.map((row) => ({
      kind: row.kind,
      path: displayPath(agentsDir, row.path),
    })),
    customTools: slice.customTools,
    builtins: slice.builtins,
    mcp: slice.mcp,
  };
}

/** Read-only catalog of the capability document and every manifest role. */
export function readCapabilityCatalog(
  agentsDir: string = defaultAgentsDir(),
): CapabilityCatalog {
  const roleIds = listRoleDefinitionIds(agentsDir);
  const document = readSpawnContracts(roleIds, agentsDir);
  return {
    sharedDefault: {
      id: "default",
      kind: "default",
      title: "Shared default",
      contract: catalogContract(agentsDir, document.noRole),
    },
    profiles: document.profiles.map((profile) => ({
      id: profile.id,
      kind: "profile" as const,
      title: profileCatalogTitle(profile.id),
      description: profile.description,
      contract: catalogContract(agentsDir, profile.slice),
    })),
    roles: document.roles.map((role) => {
      const description = loadRoleDescription(role.id, agentsDir);
      return {
        id: role.id,
        kind: "role" as const,
        title: roleCatalogTitle(role.id),
        roleId: role.id,
        profileId: role.profileId,
        profileTitle: profileCatalogTitle(role.profileId),
        launch: role.launch,
        ...(description ? { description } : {}),
        contract: catalogContract(agentsDir, role.slice),
      };
    }),
  };
}
