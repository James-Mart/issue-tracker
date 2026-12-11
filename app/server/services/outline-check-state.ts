import {
  isCommitSyncCheckOpen,
  type CommitSyncCheck,
  type Issue,
  type OutlineCheck,
  type ReviewSubmission,
} from "../schemas.js";
import { isRunLive } from "./run-live.js";

type StoryIssue = Extract<Issue, { kind: "story" }>;
type ReviewIssue = Extract<Issue, { kind: "review" }>;

export const ACTIVE_COMMIT_SYNC_STATUSES = new Set<CommitSyncCheck["status"]>([
  "checking",
  "waiting",
  "reconciling",
]);

export const ACTIVE_REVIEW_OUTLINE_CHECK_STATUSES = new Set<OutlineCheck["status"]>([
  "checking",
  "waiting",
]);

/**
 * True while a `tasking` review submission holds an active outline check:
 * `checking`, `waiting`, or settled with `amended: true` (waiting for tasking
 * to finish before its reconciler runs).
 */
export function isTaskingReviewOutlineCheckActive(
  submission: ReviewSubmission,
): boolean {
  return (
    submission.status === "tasking" &&
    submission.outlineCheck !== undefined &&
    (ACTIVE_REVIEW_OUTLINE_CHECK_STATUSES.has(submission.outlineCheck.status) ||
      submission.outlineCheck.amended === true)
  );
}

/**
 * True while a review submission's outline check is active: `checking` or
 * `waiting`, or amended by **Yes** while tasking or while its post-tasking
 * reconciler run is still live.
 */
export function isReviewSubmissionOutlineCheckActive(
  submission: ReviewSubmission,
  isLive: (conversationId: string) => boolean = isRunLive,
): boolean {
  if (isTaskingReviewOutlineCheckActive(submission)) return true;
  return (
    submission.status === "done" &&
    submission.outlineCheck?.amended === true &&
    submission.reconcilerConversationId !== undefined &&
    isLive(submission.reconcilerConversationId)
  );
}

function reviewHasActiveOutlineCheck(
  review: ReviewIssue,
  isLive: (conversationId: string) => boolean,
): boolean {
  return review.submissions.some((submission) =>
    isReviewSubmissionOutlineCheckActive(submission, isLive),
  );
}

/** Story ids whose review currently has a submission with an active outline check. */
export function storiesWithActiveReviewOutlineCheck(
  issues: readonly Issue[],
  isLive: (conversationId: string) => boolean = isRunLive,
): Set<string> {
  const open = new Set<string>();
  for (const issue of issues) {
    if (issue.kind !== "review" || issue.story === undefined) continue;
    if (reviewHasActiveOutlineCheck(issue, isLive)) {
      open.add(issue.story);
    }
  }
  return open;
}

/**
 * True when `story` has an open commit-sync outline check or is in a
 * precomputed {@link storiesWithActiveReviewOutlineCheck} set.
 */
export function storyOutlineCheckOpen(
  story: StoryIssue,
  activeReviewStories: ReadonlySet<string>,
): boolean {
  return isCommitSyncCheckOpen(story.commitSyncCheck) || activeReviewStories.has(story.id);
}

/**
 * True when `story` has an open commit-sync outline check (`queued`,
 * `checking`, `waiting`, `reconciling`, `failed`) or a review submission with
 * an active outline check.
 */
export function storyHasOpenOutlineCheck(
  story: StoryIssue,
  issues: readonly Issue[],
  isLive: (conversationId: string) => boolean = isRunLive,
): boolean {
  if (isCommitSyncCheckOpen(story.commitSyncCheck)) return true;
  return issues.some(
    (issue) =>
      issue.kind === "review" &&
      issue.story === story.id &&
      reviewHasActiveOutlineCheck(issue, isLive),
  );
}
