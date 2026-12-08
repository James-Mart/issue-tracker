import type { ModelPinsView } from "@server/services/model-pins";

const COMPOSER_TEST_MODEL_PINS: ModelPinsView = {
  pins: [
    {
      id: "composer-2.5",
      builtIn: true,
      overridden: false,
      baseModel: "composer-2.5",
      params: [],
      availability: { state: "available" },
    },
  ],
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
