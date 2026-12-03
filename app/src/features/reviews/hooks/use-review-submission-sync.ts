import { useEffect, useRef } from "react";
import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { ReviewCodeReview, ReviewView } from "@server/schemas";
import { issuesKeys } from "@/features/issues/api/keys";
import { fetchReview } from "../api/client";
import { reviewKeys } from "../api/keys";
import { useReviewQuery } from "../api/queries";
import { submissionPollInterval } from "../lib/review-submission-ui";

/**
 * How often to re-read a review while its worktree sync is held or its code
 * reviewer run is in flight.
 */
export const REVIEW_IN_FLIGHT_POLL_MS = 3_000;

function reviewRecordInterval(
  data: ReviewView | undefined,
): number | false {
  if (data?.worktreeSync || data?.codeReview?.status === "running") {
    return REVIEW_IN_FLIGHT_POLL_MS;
  }
  return submissionPollInterval(data?.submissions);
}

function submissionSignature(
  submissions: readonly { id: string; status: string }[],
): string {
  return submissions.map((submission) => `${submission.id}:${submission.status}`).join("\n");
}

function useOnSignatureChange(
  signature: string | undefined,
  onChange: () => void,
): void {
  const seen = useRef<string | undefined>(undefined);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (signature === undefined) return;
    const prior = seen.current;
    seen.current = signature;
    if (prior === undefined || prior === signature) return;
    onChangeRef.current();
  }, [signature]);
}

/**
 * After a submission status change, refresh comments and the issue list so the
 * summary, linked Tasks, and new Tasks show up. The first observation is the
 * loaded record, not a change.
 */
function useReviewSubmissionFollowUp(
  reviewId: string | undefined,
  submissions: readonly { id: string; status: string }[] | undefined,
): void {
  const qc = useQueryClient();
  const signature = submissions ? submissionSignature(submissions) : undefined;
  useOnSignatureChange(signature, () => {
    if (reviewId === undefined) return;
    void qc.invalidateQueries({ queryKey: issuesKeys.comments(reviewId) });
    void qc.invalidateQueries({ queryKey: issuesKeys.list() });
  });
}

function codeReviewSignature(codeReview: ReviewCodeReview | undefined): string {
  return codeReview ? `${codeReview.conversationId}:${codeReview.status}` : "";
}

/**
 * After a code reviewer run starts or settles, refresh comments and Activity so
 * new findings and the run's terminal status show up immediately.
 */
function useCodeReviewFollowUp(
  projectId: string,
  reviewId: string | undefined,
  codeReview: ReviewCodeReview | undefined,
  loaded: boolean,
): void {
  const qc = useQueryClient();
  const signature = loaded ? codeReviewSignature(codeReview) : undefined;
  useOnSignatureChange(signature, () => {
    if (reviewId === undefined) return;
    void qc.invalidateQueries({ queryKey: issuesKeys.comments(reviewId) });
    void qc.invalidateQueries({ queryKey: reviewKeys.agentRuns(projectId, reviewId) });
  });
}

export type ReviewRecordRead = {
  review: UseQueryResult<ReviewView, Error>;
  /** The open-time pull-request refresh for this review has succeeded. */
  headSynced: boolean;
};

/**
 * Review issue for the workbench. The first fetch of each review follows its
 * pull request head; later polls, including while a submission is tasking,
 * read the stored review.
 */
export function useReviewRecord(projectId: string, reviewId: string): ReviewRecordRead {
  const identity = `${projectId}\0${reviewId}`;
  const identityRef = useRef(identity);
  const generation = useRef(0);
  const consumed = useRef(-1);
  if (identityRef.current !== identity) {
    identityRef.current = identity;
    generation.current += 1;
  }
  const review = useReviewQuery(projectId, reviewId, {
    refetchInterval: (query) => reviewRecordInterval(query.state.data),
    queryFn: async () => {
      const generationAtStart = generation.current;
      const refresh = consumed.current !== generationAtStart;
      const view = await fetchReview(projectId, reviewId, { refreshHead: refresh });
      // A fetch that outlives navigation must not consume the next review's open refresh.
      if (refresh && generation.current === generationAtStart) {
        consumed.current = generationAtStart;
      }
      return view;
    },
  });
  useReviewSubmissionFollowUp(reviewId, review.data?.submissions);
  useCodeReviewFollowUp(
    projectId,
    reviewId,
    review.data?.codeReview,
    review.data !== undefined,
  );
  return { review, headSynced: consumed.current === generation.current };
}
