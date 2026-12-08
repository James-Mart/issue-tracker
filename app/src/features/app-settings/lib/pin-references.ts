import { ApiError } from "@/lib/api/errors";
import type { ReferenceCounts } from "@server/services/model-references";

const REFERENCE_KIND_LABELS: Record<keyof ReferenceCounts, string> = {
  taskModel: "Tasks",
  effortStakeholder: "Stakeholders",
  mappingCells: "Mapping cells",
  decomposerSlots: "Decomposer slots",
  conversations: "Conversations",
};

export const REFERENCE_KINDS: readonly {
  key: keyof ReferenceCounts;
  label: string;
}[] = (Object.keys(REFERENCE_KIND_LABELS) as (keyof ReferenceCounts)[]).map(
  (key) => ({ key, label: REFERENCE_KIND_LABELS[key] }),
);

export function totalReferenceCount(counts: ReferenceCounts): number {
  return REFERENCE_KINDS.reduce((sum, { key }) => sum + counts[key], 0);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * Validate the `references` payload carried by a 409 DELETE conflict response
 * before writing it into the references query cache.
 */
export function extractConflictReferences(
  err: Error,
): ReferenceCounts | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  if (!err.body || typeof err.body !== "object" || !("references" in err.body)) {
    return null;
  }
  const raw = (err.body as { references: unknown }).references;
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  const parsed = {} as ReferenceCounts;
  for (const { key } of REFERENCE_KINDS) {
    const value = candidate[key];
    if (!isNonNegativeInt(value)) return null;
    parsed[key] = value;
  }
  return parsed;
}
