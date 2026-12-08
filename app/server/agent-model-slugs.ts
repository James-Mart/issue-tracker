import type { ModelParameterDefinition } from "@cursor/sdk";
import { existsSync, readFileSync } from "fs";

export type AgentModelCatalogEntry = {
  id: string;
  displayName: string;
  aliases?: string[];
  parameters?: ModelParameterDefinition[];
  [key: string]: unknown;
};

export type AgentModelCatalogFile = {
  fetchedAt: string;
  models: AgentModelCatalogEntry[];
};

/** Story freshness window for the on-disk SDK model catalog. */
export const MODEL_SLUG_CATALOG_TTL_MS = 60 * 60 * 1000;

/** Test harness: skip live SDK sync in CLI subprocesses. */
export const SKIP_AGENT_MODEL_SLUG_SYNC_ENV = "ISSUE_TRACKER_SKIP_MODEL_SLUG_SYNC";

export function shouldSyncAgentModelSlugsFromSdk(): boolean {
  return process.env[SKIP_AGENT_MODEL_SLUG_SYNC_ENV] !== "1";
}

function isParameterValue(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const choice = value as Record<string, unknown>;
  return typeof choice.value === "string";
}

function isParameterDefinition(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const param = value as Record<string, unknown>;
  return (
    typeof param.id === "string" &&
    Array.isArray(param.values) &&
    param.values.every(isParameterValue)
  );
}

function isCatalogEntry(value: unknown): value is AgentModelCatalogEntry {
  if (value === null || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== "string" || typeof entry.displayName !== "string") {
    return false;
  }
  if (
    entry.parameters !== undefined &&
    (!Array.isArray(entry.parameters) ||
      !entry.parameters.every(isParameterDefinition))
  ) {
    return false;
  }
  return true;
}

function parseCatalog(raw: unknown): AgentModelCatalogFile | null {
  if (raw === null || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.fetchedAt !== "string" || !Array.isArray(body.models)) {
    return null;
  }
  if (!body.models.every(isCatalogEntry)) return null;
  return { fetchedAt: body.fetchedAt, models: body.models };
}

export function isUsableAgentModelCatalog(
  catalog: AgentModelCatalogFile | null,
): catalog is AgentModelCatalogFile {
  return catalog !== null && catalog.models.length > 0;
}

export function readAgentModelSlugCatalog(
  catalogPath: string,
): AgentModelCatalogFile | null {
  if (!existsSync(catalogPath)) return null;
  try {
    return parseCatalog(JSON.parse(readFileSync(catalogPath, "utf8")));
  } catch {
    return null;
  }
}
