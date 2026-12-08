import { mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";
import {
  MODEL_SLUG_CATALOG_TTL_MS,
  isUsableAgentModelCatalog,
  readAgentModelSlugCatalog,
  shouldSyncAgentModelSlugsFromSdk,
  type AgentModelCatalogEntry,
  type AgentModelCatalogFile,
} from "./agent-model-slugs.js";
import { modelSlugCatalogPath } from "./config.js";
import type { AgentSdk } from "./services/agent-sdk.js";

export { MODEL_SLUG_CATALOG_TTL_MS };
export type { AgentModelCatalogEntry, AgentModelCatalogFile };

export type EnsureAgentModelSlugCatalogOptions = {
  sdk?: Pick<AgentSdk, "listModels">;
  catalogPath?: string;
  now?: () => number;
  ttlMs?: number;
  /** Bypass the freshness window and re-read from the SDK now. */
  force?: boolean;
};

export type SyncedAgentModelCatalog = {
  models: AgentModelCatalogEntry[];
  fetchedAt: string;
};

function isFreshCatalog(
  catalog: AgentModelCatalogFile,
  nowMs: number,
  ttlMs: number,
): boolean {
  const fetchedMs = Date.parse(catalog.fetchedAt);
  if (Number.isNaN(fetchedMs)) return false;
  return nowMs - fetchedMs < ttlMs;
}

export function writeAgentModelSlugCatalog(
  catalogPath: string,
  models: readonly AgentModelCatalogEntry[],
  fetchedAt: string = new Date().toISOString(),
): void {
  mkdirSync(dirname(catalogPath), { recursive: true });
  writeFileSync(
    catalogPath,
    `${JSON.stringify({ fetchedAt, models }, null, 2)}\n`,
  );
}

/**
 * Ensure a fresh on-disk catalog, refreshing when the file is missing/stale
 * (or when `force` is true). Keeps a usable stale file when refresh fails;
 * fails loud only when there is no usable on-disk catalog. Returns `null`
 * when sync is skipped via env.
 */
export async function ensureAgentModelSlugCatalog(
  options: EnsureAgentModelSlugCatalogOptions = {},
): Promise<SyncedAgentModelCatalog | null> {
  if (!shouldSyncAgentModelSlugsFromSdk()) return null;

  const catalogPath = options.catalogPath ?? modelSlugCatalogPath;
  const nowMs = (options.now ?? Date.now)();
  const ttlMs = options.ttlMs ?? MODEL_SLUG_CATALOG_TTL_MS;
  const disk = readAgentModelSlugCatalog(catalogPath);

  if (
    !options.force &&
    isUsableAgentModelCatalog(disk) &&
    isFreshCatalog(disk, nowMs, ttlMs)
  ) {
    return { models: disk.models, fetchedAt: disk.fetchedAt };
  }

  let sdkModule: typeof import("./services/agent-sdk.js") | undefined;
  let sdk: Pick<AgentSdk, "listModels">;
  if (options.sdk) {
    sdk = options.sdk;
  } else {
    sdkModule = await import("./services/agent-sdk.js");
    sdk = sdkModule.agentSdk;
  }

  let refreshError: unknown;
  try {
    const models: AgentModelCatalogEntry[] = (await sdk.listModels()).map(
      (model) => ({ ...model }),
    );
    if (models.length > 0) {
      const fetchedAt = new Date(nowMs).toISOString();
      writeAgentModelSlugCatalog(catalogPath, models, fetchedAt);
      return { models, fetchedAt };
    }
  } catch (err) {
    // Refresh failed — fall through to usable stale disk, else fail loud.
    refreshError = err;
  }

  if (isUsableAgentModelCatalog(disk)) {
    return { models: disk.models, fetchedAt: disk.fetchedAt };
  }

  if (refreshError !== undefined) {
    const { CursorAgentError } =
      sdkModule ?? (await import("./services/agent-sdk.js"));
    if (refreshError instanceof CursorAgentError) {
      throw refreshError;
    }
  }

  throw new Error(
    `agent model slug catalog unavailable at ${catalogPath}: listModels failed or returned no models and no usable on-disk catalog`,
  );
}
