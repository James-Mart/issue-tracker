import { useCallback, useSyncExternalStore } from "react";
import type { EffortArtifacts } from "@server/services/efforts";
import { EFFORT_ARTIFACT_KEYS, type EffortArtifactKey } from "./effort-artifact-catalog";

/** One artifact-filter selection for this browser, on every Project Structure tab. */
export const STRUCTURE_ARTIFACT_FILTER_STORAGE_KEY =
  "issue-tracker.structure-artifact-filters";

export type ArtifactTriState = "any" | "has" | "lacks";

export type ArtifactFilters = Record<EffortArtifactKey, ArtifactTriState>;

const NEXT_TRI_STATE: Record<ArtifactTriState, ArtifactTriState> = {
  any: "has",
  has: "lacks",
  lacks: "any",
};

function copyDefaultFilters(): ArtifactFilters {
  const filters = {} as ArtifactFilters;
  for (const key of EFFORT_ARTIFACT_KEYS) filters[key] = "any";
  return filters;
}

export function artifactFiltersAreDefault(filters: ArtifactFilters): boolean {
  return EFFORT_ARTIFACT_KEYS.every((key) => filters[key] === "any");
}

/** Next chip state. The cycle is any, then has, then lacks. */
function cycleArtifactFilter(state: ArtifactTriState): ArtifactTriState {
  return NEXT_TRI_STATE[state];
}

/** A row stays when every chip matches. `any` matches either presence. */
export function effortMatchesArtifactFilters(
  artifacts: EffortArtifacts,
  filters: ArtifactFilters,
): boolean {
  return EFFORT_ARTIFACT_KEYS.every((key) => {
    const state = filters[key];
    if (state === "any") return true;
    return state === "has" ? artifacts[key] : !artifacts[key];
  });
}

function isTriState(value: unknown): value is ArtifactTriState {
  return value === "any" || value === "has" || value === "lacks";
}

/**
 * A stored selection this browser cannot read is every chip on any.
 * Browser storage is external input.
 */
function parseStructureArtifactFilters(raw: string | null): ArtifactFilters {
  if (raw === null) return copyDefaultFilters();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return copyDefaultFilters();
    const record = parsed as Record<string, unknown>;
    const filters = copyDefaultFilters();
    for (const key of EFFORT_ARTIFACT_KEYS) {
      const value = record[key];
      if (!isTriState(value)) return copyDefaultFilters();
      filters[key] = value;
    }
    return filters;
  } catch {
    return copyDefaultFilters();
  }
}

const listeners = new Set<() => void>();

let cachedRaw: string | null | undefined;
let cachedFilters: ArtifactFilters = copyDefaultFilters();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readStructureArtifactFilters(): ArtifactFilters {
  const raw = localStorage.getItem(STRUCTURE_ARTIFACT_FILTER_STORAGE_KEY);
  if (raw === cachedRaw) return cachedFilters;
  cachedRaw = raw;
  cachedFilters = parseStructureArtifactFilters(raw);
  return cachedFilters;
}

function writeStructureArtifactFilters(filters: ArtifactFilters): void {
  if (artifactFiltersAreDefault(filters)) {
    localStorage.removeItem(STRUCTURE_ARTIFACT_FILTER_STORAGE_KEY);
    cachedRaw = null;
    cachedFilters = copyDefaultFilters();
  } else {
    const raw = JSON.stringify(filters);
    localStorage.setItem(STRUCTURE_ARTIFACT_FILTER_STORAGE_KEY, raw);
    cachedRaw = raw;
    cachedFilters = filters;
  }
  for (const listener of listeners) listener();
}

/** The Structure artifact chips stored in this browser. */
export function useStructureArtifactFilters(): {
  filters: ArtifactFilters;
  cycle: (key: EffortArtifactKey) => void;
} {
  const filters = useSyncExternalStore(subscribe, readStructureArtifactFilters);
  const cycle = useCallback((key: EffortArtifactKey) => {
    const current = readStructureArtifactFilters();
    writeStructureArtifactFilters({
      ...current,
      [key]: cycleArtifactFilter(current[key]),
    });
  }, []);
  return { filters, cycle };
}
