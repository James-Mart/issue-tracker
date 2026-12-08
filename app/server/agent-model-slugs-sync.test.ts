import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  MODEL_SLUG_CATALOG_TTL_MS,
  ensureAgentModelSlugCatalog,
  writeAgentModelSlugCatalog,
} from "./agent-model-slugs-sync.js";

let catalogRoots: string[] = [];

afterEach(() => {
  for (const root of catalogRoots) {
    rmSync(root, { recursive: true, force: true });
  }
  catalogRoots = [];
});

function tempCatalogPath(): string {
  const root = mkdtempSync(join(tmpdir(), "model-slug-catalog-"));
  catalogRoots.push(root);
  return join(root, "model-slug-catalog.json");
}

describe("ensureAgentModelSlugCatalog", () => {
  it("keeps usable stale disk when listModels fails", async () => {
    const catalogPath = tempCatalogPath();
    const fetchedAt = new Date("2026-08-11T12:00:00.000Z").toISOString();
    writeAgentModelSlugCatalog(
      catalogPath,
      [{ id: "stale-keep", displayName: "Keep" }],
      fetchedAt,
    );
    const before = readFileSync(catalogPath, "utf8");
    const synced = await ensureAgentModelSlugCatalog({
      catalogPath,
      now: () => Date.parse(fetchedAt) + MODEL_SLUG_CATALOG_TTL_MS + 1,
      sdk: {
        listModels: async () => {
          throw new Error("offline");
        },
      },
    });
    expect(synced).toEqual({
      fetchedAt,
      models: [{ id: "stale-keep", displayName: "Keep" }],
    });
    expect(readFileSync(catalogPath, "utf8")).toBe(before);
  });

  it("fails loud when there is no usable cache and sync fails", async () => {
    const catalogPath = tempCatalogPath();
    await expect(
      ensureAgentModelSlugCatalog({
        catalogPath,
        sdk: {
          listModels: async () => {
            throw new Error("offline");
          },
        },
      }),
    ).rejects.toThrow(/no usable on-disk catalog/);
    expect(existsSync(catalogPath)).toBe(false);
  });
});
