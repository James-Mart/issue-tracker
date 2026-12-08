/**
 * Refresh the agent model-slug catalog when stale without statically pulling
 * `model-pins` (and the SDK sync graph) onto read-command CLI startup.
 */
export async function refreshPinCatalogIfStale(): Promise<void> {
  const { refreshCatalogIfStale } = await import(
    "./server/services/model-pins.js"
  );
  await refreshCatalogIfStale();
}

/** Run a lazy module load in parallel with `refreshPinCatalogIfStale`. */
export async function withFreshPinCatalog<T>(load: () => Promise<T>): Promise<T> {
  const [loaded] = await Promise.all([load(), refreshPinCatalogIfStale()]);
  return loaded;
}
