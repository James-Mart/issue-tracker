import { describe, expect, it } from "vitest";
import { BUILT_IN_PINS, pinToModelSelection } from "./built-in-model-pins.js";

describe("pinToModelSelection", () => {
  // The SDK reads `id` and `params` and nothing else, so a parameter promoted
  // to a top-level key is dropped in silence and the pin runs at the backend's
  // defaults.
  it("carries parameters in params rather than as top-level keys", () => {
    for (const pin of BUILT_IN_PINS) {
      const selection = pinToModelSelection(pin);
      expect(Object.keys(selection).sort()).toEqual(
        selection.params ? ["id", "params"] : ["id"],
      );
      for (const param of selection.params ?? []) {
        expect(typeof param.value).toBe("string");
      }
    }
  });
});
