import type { Comment } from "../schemas.js";

export const CODE_REVIEWER_ROLE = "issue-tracker-code-reviewer";

/**
 * Reviews whose code reviewer launch is in progress (before the conversation
 * exists and enters `startingRuns`). Process memory only.
 */
const launchingReviews = new Set<string>();

/**
 * Runs whose conversation exists and whose first turn is not live yet.
 * Process memory only: a restart forgets a run that never went live.
 */
const startingRuns = new Set<string>();

async function trackWhileBusy(
  busy: Set<string>,
  id: string,
  work: () => Promise<void>,
): Promise<void> {
  busy.add(id);
  try {
    await work();
  } finally {
    busy.delete(id);
  }
}

export function trackCodeReviewLaunch(
  reviewId: string,
  launch: () => Promise<void>,
): Promise<void> {
  return trackWhileBusy(launchingReviews, reviewId, launch);
}

/** True while a launch for `reviewId` has passed validation and not settled yet. */
export function isCodeReviewLaunching(reviewId: string): boolean {
  return launchingReviews.has(reviewId);
}

export function trackCodeReviewStart(
  conversationId: string,
  start: () => Promise<void>,
): Promise<void> {
  return trackWhileBusy(startingRuns, conversationId, start);
}

/** True from a run's launch until its first turn is live or its start failed. */
export function isCodeReviewStarting(conversationId: string): boolean {
  return startingRuns.has(conversationId);
}

/**
 * Findings per code reviewer run, keyed by that run's conversation id.
 * `stored` is the comments as the log holds them: a publication replaces a
 * finding's source on read, and that finding still counts for its run.
 */
export function codeReviewFindingCounts(stored: readonly Comment[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const message of stored) {
    if (message.source?.kind !== "code-reviewer") continue;
    const { runId } = message.source;
    counts.set(runId, (counts.get(runId) ?? 0) + 1);
  }
  return counts;
}
