import type { SDKModel } from "@cursor/sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { agentSdk } from "./agent-sdk.js";
import {
  BUILT_IN_PINS,
  derivePinAvailability,
  formatPinUnavailableReason,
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
    let catalog: SDKModel[];

    beforeAll(async () => {
      catalog = await agentSdk.listModels();
      expect(catalog.length).toBeGreaterThan(0);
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
