import { COMPOSER_25_PIN_ID } from "@server/services/built-in-model-pins";
import type { PinView } from "@server/services/model-pins";

export const COMPOSER_TEST_PIN: PinView = {
  id: COMPOSER_25_PIN_ID,
  builtIn: true,
  overridden: false,
  baseModel: COMPOSER_25_PIN_ID,
  params: [],
  availability: { state: "available" },
};
