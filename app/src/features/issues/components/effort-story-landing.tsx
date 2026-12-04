import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import type { DerivedState, IssueRecord } from "@server/schemas";
import type { PrFacts, PrUnavailable } from "@server/services/delivery";
import { githubPullRequestUrl } from "@server/services/github-pr-url";
import { Button } from "@/components/ui/button";
import type { StoryReviewActions } from "@/features/reviews/hooks/use-open-or-create-story-review";
import { reviewIssuePath } from "@/features/reviews/lib/links";
import { useMergeStory } from "../api/mutations";
import { useProjectPullRequestsQuery } from "../api/queries";
import { mergeControlFor } from "../lib/merge-control";
import { isPrUnavailable } from "../lib/pr-facts";
import { pullRequestSummary } from "../lib/pull-request-summary";
import { IssueLink } from "./issue-link";
import { MergePrDialog } from "./merge-pr-dialog";

type StoryRecord = Extract<IssueRecord, { kind: "story" }>;

export const QUIET_LINK = "h-auto px-0 py-0 text-sm font-normal";

/** Policies whose Stories a human merges. The others merge on their own. */
export function isReviewedPolicy(policy: DerivedState["mergePolicy"]): boolean {
  return policy === "manual" || policy === "pull-request";
}

/** `none` hides the landing action: merged, still loading, or no pull request to judge. */
type LandingOffer = "merge" | "auto" | "open-story" | "none";

/**
 * The Story page's merge button when GitHub would show it, otherwise Open
 * Story for a manual Story with no pull request or a pull request GitHub
 * will not merge yet. A failed pull-request read also withholds Merge, as
 * the Story page does when facts are missing, and offers Open Story so the
 * human can land from that page.
 */
function landingOffer(
  story: StoryRecord,
  policy: DerivedState["mergePolicy"],
  entry: PrFacts | PrUnavailable | undefined,
  prsPending: boolean,
  prsFailed: boolean,
): LandingOffer {
  if (story.merged || !isReviewedPolicy(policy)) return "none";
  if (!story.prUrl) return policy === "manual" ? "open-story" : "none";
  if (prsPending) return "none";
  if (prsFailed || entry === undefined || isPrUnavailable(entry)) return "open-story";
  const merge = pullRequestSummary(entry, story.merged).merge;
  if (merge === "auto") return "auto";
  if (merge === "merge") return "merge";
  return "open-story";
}

function OpenReviewAction({
  projectId,
  storyId,
  reviewId,
  pending,
  onOpen,
}: {
  projectId: string;
  storyId: string;
  reviewId: string | undefined;
  pending: boolean;
  onOpen: (newTab: boolean) => void;
}) {
  const testId = `effort-open-review-${storyId}`;
  if (reviewId) {
    return (
      <Button asChild variant="link" size="sm" className={QUIET_LINK}>
        <Link to={reviewIssuePath(projectId, reviewId)} data-testid={testId}>
          Open review
        </Link>
      </Button>
    );
  }
  const start = (event: MouseEvent<HTMLButtonElement>) => {
    onOpen(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
  };
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className={QUIET_LINK}
      data-testid={testId}
      aria-busy={pending || undefined}
      disabled={pending}
      onClick={start}
    >
      Start review
    </Button>
  );
}

function QuietMergeButton({
  storyId,
  auto,
  onMerge,
}: {
  storyId: string;
  auto: boolean;
  onMerge: (storyId: string) => void;
}) {
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className={QUIET_LINK}
      data-testid={`effort-story-merge-${storyId}`}
      onClick={() => onMerge(storyId)}
    >
      {auto ? "Enable auto-merge" : "Merge"}
    </Button>
  );
}

function OpenStoryAction({ storyId }: { storyId: string }) {
  return (
    <span data-testid={`effort-open-story-${storyId}`}>
      <IssueLink id={storyId} className="text-sm font-normal text-primary hover:underline">
        Open Story
      </IssueLink>
    </span>
  );
}

function PrLink({ url, number, storyId }: { url: string; number: number | undefined; storyId: string }) {
  return (
    <Button asChild variant="link" size="sm" className={QUIET_LINK}>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        data-testid={`effort-pr-link-${storyId}`}
      >
        {number === undefined ? "PR" : `PR #${number}`}
      </a>
    </Button>
  );
}

/**
 * A Work root rail Story's quiet review and landing actions: Open review or
 * Start review, the Story page's merge button for a Story a human merges,
 * and its pull request link. A merged Story offers only its existing review,
 * and Start review waits for the Story's first Task commit.
 */
export function StoryLandingActions({
  story,
  projectId,
  derived,
  prs,
  hasCommits,
  reviews,
  onMerge,
}: {
  story: StoryRecord;
  projectId: string;
  derived: DerivedState | undefined;
  prs: StoryPullRequests;
  hasCommits: boolean;
  reviews: StoryReviewActions;
  onMerge: (storyId: string) => void;
}) {
  const entry = prs.data?.prs[story.id];
  const offer = landingOffer(story, derived?.mergePolicy, entry, prs.isPending, prs.isError);
  const facts = entry && !isPrUnavailable(entry) ? entry : undefined;
  const number = facts?.number ?? (story.prUrl ? githubPullRequestUrl(story.prUrl)?.number : undefined);
  const reviewId = reviews.reviewFor(story.id)?.id;
  return (
    <>
      {reviewId || (!story.merged && hasCommits) ? (
        <OpenReviewAction
          projectId={projectId}
          storyId={story.id}
          reviewId={reviewId}
          pending={reviews.pendingStoryId === story.id}
          onOpen={(newTab) => reviews.openReview(story.id, newTab)}
        />
      ) : null}
      {offer === "merge" || offer === "auto" ? (
        <QuietMergeButton storyId={story.id} auto={offer === "auto"} onMerge={onMerge} />
      ) : null}
      {offer === "open-story" ? <OpenStoryAction storyId={story.id} /> : null}
      {story.prUrl ? (
        <PrLink url={facts?.url ?? story.prUrl} number={number} storyId={story.id} />
      ) : null}
    </>
  );
}

export type StoryPullRequests = {
  data?: { prs: Record<string, PrFacts | PrUnavailable> };
  isPending: boolean;
  isError: boolean;
};

/** The Story page's merge confirmation, opened from a Story rail Merge button. */
export function StoryMergeConfirm({
  storyId,
  projectId,
  onClose,
}: {
  storyId: string;
  projectId: string;
  onClose: () => void;
}) {
  const prs = useProjectPullRequestsQuery(projectId);
  const mergeStory = useMergeStory(projectId);
  const entry = prs.data?.prs[storyId];
  const facts = entry && !isPrUnavailable(entry) ? entry : undefined;
  const control = facts ? mergeControlFor(facts) : undefined;
  const unavailable =
    prs.isSuccess && (control === undefined || control.mode === "unavailable");

  useEffect(() => {
    if (!prs.isError) return;
    const err = prs.error;
    toast.error(err instanceof Error ? err.message : "Could not load the pull request");
    onClose();
  }, [prs.isError, prs.error, onClose]);

  useEffect(() => {
    if (unavailable) onClose();
  }, [unavailable, onClose]);

  if (!control || control.mode === "unavailable") return null;
  const auto = control.mode === "auto";
  return (
    <MergePrDialog
      open
      headRefOid={control.headRefOid}
      auto={auto}
      confirming={mergeStory.isPending}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onConfirm={() => {
        mergeStory.mutate(
          {
            id: storyId,
            auto: auto || undefined,
            matchHeadCommit: control.headRefOid,
          },
          { onSuccess: onClose },
        );
      }}
    />
  );
}

/** One confirmation for Merge from the strip or any Story rail row. */
export function useStoryMergeConfirm(projectId: string) {
  const [storyId, setStoryId] = useState<string | undefined>();
  const close = useCallback(() => setStoryId(undefined), []);
  const dialog = storyId ? (
    <StoryMergeConfirm storyId={storyId} projectId={projectId} onClose={close} />
  ) : null;
  return { requestMerge: setStoryId, dialog };
}
