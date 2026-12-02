import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { ReviewRecordView } from "@server/schemas";
import { fetchReviews } from "../api/client";
import { reviewKeys } from "../api/keys";
import { useOpenReview } from "../api/mutations";
import { useReviewsQuery } from "../api/queries";
import { useGoToReviewIssue } from "./use-go-to-review-issue";

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Could not open the review";
}

function reviewsByStory(reviews: readonly ReviewRecordView[]): Map<string, ReviewRecordView> {
  const map = new Map<string, ReviewRecordView>();
  for (const review of reviews) {
    if (review.story) map.set(review.story, review);
  }
  return map;
}

export type StoryReviewActions = {
  reviewFor: (storyId: string) => ReviewRecordView | undefined;
  openReview: (storyId: string, newTab?: boolean) => void;
  pendingStoryId: string | undefined;
};

/**
 * Open the Story's review workbench. A Story that already has a review goes
 * there; otherwise this creates one and then opens it.
 */
export function useOpenOrCreateStoryReview(projectId: string): StoryReviewActions {
  const reviews = useReviewsQuery(projectId);
  const open = useOpenReview(projectId);
  const go = useGoToReviewIssue(projectId);
  const qc = useQueryClient();

  const byStory = useMemo(
    () => reviewsByStory(reviews.data?.reviews ?? []),
    [reviews.data],
  );

  const reviewFor = (storyId: string): ReviewRecordView | undefined => byStory.get(storyId);

  const openReview = (storyId: string, newTab = false) => {
    const cached = reviewFor(storyId);
    if (cached) {
      go(cached.id, newTab);
      return;
    }
    void qc
      .fetchQuery({
        queryKey: reviewKeys.list(projectId),
        queryFn: () => fetchReviews(projectId),
      })
      .then(
        (list) => {
          const existing = reviewsByStory(list.reviews).get(storyId);
          if (existing) {
            go(existing.id, newTab);
            return;
          }
          return open.mutateAsync(storyId).then(
            (created) => {
              go(created.id, newTab);
            },
            () => {
              // useOpenReview already toasts.
            },
          );
        },
        (err: unknown) => {
          toast.error(messageOf(err));
        },
      );
  };

  return {
    reviewFor,
    openReview,
    pendingStoryId: open.isPending ? open.variables : undefined,
  };
}
