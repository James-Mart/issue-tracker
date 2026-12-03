import type { ReviewCodeReview } from "@server/schemas";
import { formatRelativeUpdatedAt } from "@/features/issues/lib/format-relative-updated-at";

/** How many findings a code reviewer run posted, as the header and Activity say it. */
export function findingCountLabel(count: number): string {
  if (count === 0) return "no findings";
  return count === 1 ? "1 finding" : `${count} findings`;
}

/**
 * Metadata-line chip for the latest code reviewer run. Only a completed run
 * has one.
 */
export function codeReviewChipLabel(
  codeReview: ReviewCodeReview | undefined,
  nowMs?: number,
): string | undefined {
  if (codeReview?.status !== "completed" || !codeReview.endedAt) return undefined;
  const ended = formatRelativeUpdatedAt(codeReview.endedAt, nowMs);
  return `Reviewed ${ended} · ${findingCountLabel(codeReview.findingCount)}`;
}
