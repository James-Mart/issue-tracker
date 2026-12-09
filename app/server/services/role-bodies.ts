import { existsSync, readdirSync, readFileSync } from "fs";
import { join } from "path";
import { pluginDir } from "../config.js";
import {
  splitFrontmatter,
  type AgentFrontmatter,
} from "./agent-definitions.js";
import {
  BUILT_IN_PINS_BY_ID,
  findRetiredBuiltIn,
} from "./built-in-model-pins.js";
import { loadCapabilityManifest, MANIFEST_FILE } from "./role-manifest.js";

export function defaultAgentsDir(): string {
  return join(pluginDir, "agents");
}

function hasModelPin(model: unknown): model is string {
  return (
    typeof model === "string" && model.length > 0 && model !== "inherit"
  );
}

function requireFrontmatterModelPin(fileName: string, model: unknown): string {
  if (!hasModelPin(model)) {
    throw new Error(`${fileName}: missing model pin`);
  }
  return model;
}

function requireModelPin(fileName: string, model: unknown): string {
  const pin = requireFrontmatterModelPin(fileName, model);
  const retired = findRetiredBuiltIn(pin);
  if (retired) {
    throw new Error(
      `${fileName}: retired model pin "${pin}" (successor: "${retired.resolvesTo}")`,
    );
  }
  if (!BUILT_IN_PINS_BY_ID.has(pin)) {
    throw new Error(`${fileName}: unknown model pin "${pin}"`);
  }
  return pin;
}

function readRoleFile(
  name: string,
  agentsDir: string,
): { fileName: string; frontmatter: AgentFrontmatter } {
  const fileName = `${name}.md`;
  const source = readFileSync(join(agentsDir, fileName), "utf8");
  const parsed = splitFrontmatter(source);
  if (!parsed) {
    throw new Error(`${fileName}: failed to parse frontmatter`);
  }
  return { fileName, frontmatter: parsed.frontmatter };
}

/** All role definition ids on disk: `agents/*.md` except includes (`_*`). */
export function listRoleDefinitionIds(
  agentsDir: string = defaultAgentsDir(),
): string[] {
  let entries: string[];
  try {
    entries = readdirSync(agentsDir);
  } catch (err) {
    throw new Error(`agents directory unreadable: ${agentsDir}`, {
      cause: err,
    });
  }
  return entries
    .filter((entry) => entry.endsWith(".md") && !entry.startsWith("_"))
    .map((entry) => entry.slice(0, -".md".length))
    .sort((a, b) => a.localeCompare(b));
}

/** Role ids that `delegate` may spawn (omits server-launched session-only roles). */
export function listSpawnableRoleIds(
  agentsDir: string = defaultAgentsDir(),
): string[] {
  const roleIds = listRoleDefinitionIds(agentsDir);
  const manifest = loadCapabilityManifest(agentsDir, roleIds);
  return roleIds.filter((id) => manifest.roles[id]!.launch.includes("delegable"));
}

/** Read a spawnable role's frontmatter model pin without checking built-in membership. */
export function readRoleModelPin(
  name: string,
  agentsDir: string = defaultAgentsDir(),
): string {
  const { fileName, frontmatter } = readRoleFile(name, agentsDir);
  return requireFrontmatterModelPin(fileName, frontmatter.model);
}

/** Read a spawnable role's frontmatter model pin. */
export function loadRoleModelPin(
  name: string,
  agentsDir: string = defaultAgentsDir(),
): string {
  const { fileName, frontmatter } = readRoleFile(name, agentsDir);
  return requireModelPin(fileName, frontmatter.model);
}

function requireReadOnlyFlag(fileName: string, value: unknown): void {
  if (value !== undefined && typeof value !== "boolean") {
    throw new Error(`${fileName}: readonly must be a boolean`);
  }
}

/**
 * Whether the role writes into a Story worktree and so must hold it alone
 * (`worktree: exclusive`). Read-only roles such as reviewers omit it.
 */
export function loadRoleWorktreeExclusive(
  name: string,
  agentsDir: string = defaultAgentsDir(),
): boolean {
  return readRoleFile(name, agentsDir).frontmatter.worktree === "exclusive";
}

/** Frontmatter description for a spawnable role, when the file has one. */
export function loadRoleDescription(
  name: string,
  agentsDir: string = defaultAgentsDir(),
): string | undefined {
  const description = readRoleFile(name, agentsDir).frontmatter.description;
  if (typeof description !== "string") return undefined;
  const trimmed = description.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Fail fast when a role definition is missing required frontmatter. */
export function validateRoleBodies(
  agentsDir: string = defaultAgentsDir(),
): void {
  const roleIds = listRoleDefinitionIds(agentsDir);
  const manifest = existsSync(join(agentsDir, MANIFEST_FILE))
    ? loadCapabilityManifest(agentsDir, roleIds)
    : undefined;
  for (const roleId of roleIds) {
    const entry = `${roleId}.md`;
    const source = readFileSync(join(agentsDir, entry), "utf8");
    const parsed = splitFrontmatter(source);
    if (!parsed) {
      throw new Error(`${entry}: failed to parse frontmatter`);
    }

    const { name, model, worktree } = parsed.frontmatter;
    if (typeof name !== "string" || name.length === 0) {
      throw new Error(`${entry}: missing name`);
    }
    const delegable =
      manifest === undefined ||
      manifest.roles[roleId]!.launch.includes("delegable");
    if (delegable || model !== undefined) {
      requireModelPin(entry, model);
    }
    requireReadOnlyFlag(entry, parsed.frontmatter.readonly);
    if (worktree !== undefined && worktree !== "exclusive") {
      throw new Error(`${entry}: worktree must be "exclusive" when set`);
    }
  }
}
