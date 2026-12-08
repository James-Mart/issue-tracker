import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BUILT_IN_PINS,
  derivePinAvailability,
  formatPinUnavailableReason,
  readFreshCatalog,
  type CatalogModelLike,
} from "./model-pins.js";

// Live SDK suite: authored and preserved, but excluded from the default
// `npm test` (which must never contact the SDK/network or spend tokens).
// Enabled only via `npm run test:live`, which sets `CURSOR_SDK_LIVE` and
// requires a real `CURSOR_API_KEY`. This one only reads the model catalog, so
// it spends no tokens.

/**
 * Every built-in pin is checked here against the live catalog because the SDK
 * validates nothing inside `params`: an id or value the backend dropped, or a
 * newly advertised parameter the pin omits, would silently fall back to backend
 * defaults. Every built-in pin must set an advertised value for every parameter
 * its base model advertises.
 */
describe.skipIf(!process.env.CURSOR_SDK_LIVE)(
  "built-in pins against the live catalog",
  () => {
    let catalogDir: string;
    let catalog: readonly CatalogModelLike[];

    beforeAll(async () => {
      catalogDir = mkdtempSync(join(tmpdir(), "built-in-model-pins-live-"));
      const fresh = await readFreshCatalog({
        catalogPath: join(catalogDir, "model-slug-catalog.json"),
        force: true,
      });
      catalog = fresh.models;
      expect(catalog.length).toBeGreaterThan(0);
    });

    afterAll(() => {
      if (catalogDir) {
        rmSync(catalogDir, { recursive: true, force: true });
      }
    });

    it("has built-in pins to check", () => {
      expect(BUILT_IN_PINS.length).toBeGreaterThan(0);
    });

    for (const pin of BUILT_IN_PINS) {
      it(`resolves ${pin.id} with full parameter coverage in the catalog`, () => {
        const availability = derivePinAvailability(pin, catalog);
        const failureMessage =
          availability.state === "unavailable"
            ? formatPinUnavailableReason(pin, availability)
            : undefined;
        expect(availability, failureMessage).toEqual({ state: "available" });
      });
    }
  },
);
