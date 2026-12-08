import { dirname, join } from "path";
import type { AgentModelCatalogEntry } from "../agent-model-slugs.js";
import { writeAgentModelSlugCatalog } from "../agent-model-slugs-sync.js";
import { BUILT_IN_PINS } from "./built-in-model-pins.js";

const DEFAULT_FETCHED_AT = "2026-07-09T14:00:00.000Z";

/** The selection a run on the built-in `composer-2.5` pin sends. */
export const COMPOSER_25_SELECTION = {
  id: "composer-2.5",
  params: [{ id: "fast", value: "true" }],
};

function buildBuiltInPinCatalogEntries(): readonly AgentModelCatalogEntry[] {
  const byBase = new Map<string, Map<string, Set<string>>>();
  for (const pin of BUILT_IN_PINS) {
    let params = byBase.get(pin.baseModel);
    if (!params) {
      params = new Map();
      byBase.set(pin.baseModel, params);
    }
    for (const param of pin.params) {
      let values = params.get(param.id);
      if (!values) {
        values = new Set();
        params.set(param.id, values);
      }
      values.add(param.value);
    }
  }
  return [...byBase.entries()].map(([baseModel, params]) => ({
    id: baseModel,
    displayName: baseModel,
    parameters: [...params.entries()].map(([id, values]) => ({
      id,
      displayName: id,
      values: [...values].map((value) => ({ value, displayName: value })),
    })),
  }));
}

/** Catalog entries advertising the base model and parameter values of every built-in pin. */
export const BUILT_IN_PIN_CATALOG_ENTRIES: readonly AgentModelCatalogEntry[] =
  buildBuiltInPinCatalogEntries();

/** Write a catalog beside `issuesDir` so every built-in pin is available in tests. */
export function seedBuiltInPinCatalog(
  issuesDir: string,
  extraModels: readonly AgentModelCatalogEntry[] = [],
): string {
  const catalogPath = join(dirname(issuesDir), "model-slug-catalog.json");
  writeAgentModelSlugCatalog(
    catalogPath,
    [...BUILT_IN_PIN_CATALOG_ENTRIES, ...extraModels],
    DEFAULT_FETCHED_AT,
  );
  return catalogPath;
}
