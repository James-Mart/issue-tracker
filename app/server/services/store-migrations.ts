import type { Issue } from "../schemas.js";
import { archivedBackfillDone, ensureArchivedBackfilled } from "./archived.js";
import { assigneeStripDone, ensureAssigneeStripped } from "./assignee-strip.js";
import {
  ensureGithubCommentsMigrated,
  githubCommentsMigrated,
} from "./github-comment-migration.js";
import { ensureKindRenamed, kindRenameDone } from "./kind-rename.js";
import {
  ensurePullRequestMergePolicyRewritten,
  pullRequestMergePolicyRewritten,
} from "./merge-policy-pull-request.js";
import { ensureMergeBaseStripped, mergeBaseStripDone } from "./merge-base.js";
import { ensureMergedAtBackfilled, mergedAtBackfillDone } from "./merge-consequences.js";
import { ensureReleasedAtBackfilled, releasedAtBackfilled } from "./release-work-root.js";
import {
  ensureReviewThreadsMigrated,
  reviewThreadsMigrated,
} from "./review-thread-migration.js";
import { refusesStoreWrites } from "./store-read-only.js";
import { ensureSpecReviewRenamed, specReviewRenameDone } from "./story-review.js";
import {
  ensureWorkQueuePositionsBackfilled,
  workQueuePositionsBackfilled,
} from "./work-queue.js";

/**
 * Run every startup migration. Marker steps no-op once their marker exists.
 * Content steps no-op when the store no longer holds what they clear.
 * `persistIssue` rewrites one parsed issue's issue.json in place.
 */
export function runStoreMigrations(persistIssue: (issue: Issue) => void): void {
  if (refusesStoreWrites()) return;
  // Kind rename and the retired pull-request policy must run before
  // parseIssue-based migrations (old kinds and that policy won't parse).
  ensureKindRenamed();
  ensurePullRequestMergePolicyRewritten();
  ensureMergeBaseStripped(persistIssue);
  ensureAssigneeStripped(persistIssue);
  ensureArchivedBackfilled(persistIssue);
  ensureMergedAtBackfilled(persistIssue);
  ensureSpecReviewRenamed();
  ensureReviewThreadsMigrated();
  ensureGithubCommentsMigrated();
  ensureWorkQueuePositionsBackfilled(persistIssue);
  ensureReleasedAtBackfilled(persistIssue);
}

/** Whether some `runStoreMigrations` step has not yet written its marker. */
export function storeMigrationsPending(): boolean {
  return !(
    kindRenameDone() &&
    pullRequestMergePolicyRewritten() &&
    mergeBaseStripDone() &&
    assigneeStripDone() &&
    archivedBackfillDone() &&
    mergedAtBackfillDone() &&
    specReviewRenameDone() &&
    reviewThreadsMigrated() &&
    githubCommentsMigrated() &&
    workQueuePositionsBackfilled() &&
    releasedAtBackfilled()
  );
}
