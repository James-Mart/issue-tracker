import type { ModelPinsView } from "@server/services/model-pins";
import { COMPOSER_TEST_PIN } from "../lib/pin-test-fixtures";

const COMPOSER_TEST_MODEL_PINS: ModelPinsView = {
  pins: [COMPOSER_TEST_PIN],
  retired: [],
  catalogFetchedAt: null,
};

export function composerModelPinsQueryResult(): {
  data: ModelPinsView;
  isLoading: false;
} {
  return {
    data: COMPOSER_TEST_MODEL_PINS,
    isLoading: false,
  };
}
