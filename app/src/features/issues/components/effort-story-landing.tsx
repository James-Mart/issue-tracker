import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { isHumanLandMergePolicy } from "@server/fields";
import type { DerivedState, IssueRecord } from "@server/schemas";
import type { PrFacts, PrUnavailable } from "@server/services/delivery";
import { githubPullRequestUrl } from "@server/services/github-pr-url";
import { Button } from "@/components/ui/button";
import type { StoryReviewActions } from "@/features/reviews/hooks/use-open-or-create-story-review";
import { reviewIssuePath } from "@/features/reviews/lib/links";
import { useMergeStory } from "../api/mutations";
import { useProjectPullRequestsQuery } from "../api/queries";
import { mergeControlFor } from "../lib/merge-control";
import type { StoryMergeGuard } from "../lib/merge-guard";
import { isPrUnavailable } from "../lib/pr-facts";
import { pullRequestSummary } from "../lib/pull-request-summary";
import { IssueLink } from "./issue-link";
import { MergePrDialog } from "./merge-pr-dialog";
import { ActionWithDisabledReason, QUIET_LINK } from "./quiet-row-action";
import {
  StoryPushButton,
  storyPushState,
  type StoryPushController,
  type StoryPushWorktree,
} from "./story-push-control";

type StoryRecord = Extract<IssueRecord, { kind: "story" }>;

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
  if (story.merged || !isHumanLandMergePolicy(policy)) return "none";
  if (!story.prUrl) return "open-story";
  if (prsPending) return "none";
  if (prsFailed || entry === undefined || isPrUnavailable(entry)) return "open-story";
  const merge = pullRequestSummary(entry, story.merged).merge;
  if (merge === "auto") return "auto";
  if (merge === "merge") return "merge";
  return "open-story";
}

export interface ResolvedStoryLanding {
  showReview: boolean;
  reviewId: string | undefined;
  showPush: boolean;
  offer: LandingOffer;
  pr: { url: string; number: number | undefined } | undefined;
  hasActions: boolean;
}

/** Resolve which landing slots a Work root Story row renders so visibility and markup share one source. */
export function resolveStoryLanding({
  story,
  derived,
  prs,
  worktree,
  hasCommits,
  reviews,
}: {
  story: StoryRecord;
  derived: DerivedState | undefined;
  prs: StoryPullRequests;
  worktree: StoryPushWorktree | undefined;
  hasCommits: boolean;
  reviews: StoryReviewActions;
}): ResolvedStoryLanding {
  const entry = prs.data?.prs[story.id];
  const offer = landingOffer(story, derived?.mergePolicy, entry, prs.isPending, prs.isError);
  const facts = entry && !isPrUnavailable(entry) ? entry : undefined;
  const reviewId = reviews.reviewFor(story.id)?.id;
  const showReview = Boolean(reviewId || (!story.merged && hasCommits));
  const showPush = storyPushState(story, worktree).visible;
  const pr = story.prUrl
    ? {
        url: facts?.url ?? story.prUrl,
        number: facts?.number ?? githubPullRequestUrl(story.prUrl)?.number,
      }
    : undefined;
  return {
    showReview,
    reviewId,
    showPush,
    offer,
    pr,
    hasActions: showReview || showPush || offer !== "none" || pr !== undefined,
  };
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
  disabledReason,
  onMerge,
}: {
  storyId: string;
  auto: boolean;
  disabledReason?: string;
  onMerge: (storyId: string) => void;
}) {
  const reasonId = disabledReason
    ? `effort-story-merge-reason-${storyId}`
    : undefined;
  return (
    <ActionWithDisabledReason
      reason={disabledReason}
      reasonId={reasonId}
      reasonTestId={`effort-story-merge-reason-${storyId}`}
    >
      <Button
        type="button"
        variant="link"
        size="sm"
        className={QUIET_LINK}
        data-testid={`effort-story-merge-${storyId}`}
        disabled={Boolean(disabledReason)}
        title={disabledReason}
        aria-describedby={reasonId}
        onClick={() => onMerge(storyId)}
      >
        {auto ? "Enable auto-merge" : "Merge"}
      </Button>
    </ActionWithDisabledReason>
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
 * A Work root rail Story's quiet review, push, and landing actions: Open review
 * or Start review, Push changes when unpushed commits remain, the Story page's
 * merge button (guarded when unpushed commits remain) for a Story a human
 * merges, and its pull request link. A merged Story offers only its existing
 * review, and Start review waits for the Story's first Task commit.
 */
export function StoryLandingActions({
  storyId,
  projectId,
  landing,
  reviews,
  push,
  mergeGuard,
  onMerge,
}: {
  storyId: string;
  projectId: string;
  landing: ResolvedStoryLanding;
  reviews: StoryReviewActions;
  push: StoryPushController;
  mergeGuard: StoryMergeGuard;
  onMerge: (storyId: string) => void;
}) {
  return (
    <>
      {landing.showReview ? (
        <OpenReviewAction
          projectId={projectId}
          storyId={storyId}
          reviewId={landing.reviewId}
          pending={reviews.pendingStoryId === storyId}
          onOpen={(newTab) => reviews.openReview(storyId, newTab)}
        />
      ) : null}
      {landing.showPush ? <StoryPushButton storyId={storyId} push={push} quiet /> : null}
      {landing.offer === "merge" || landing.offer === "auto" ? (
        <QuietMergeButton
          storyId={storyId}
          auto={landing.offer === "auto"}
          disabledReason={mergeGuard.reason}
          onMerge={onMerge}
        />
      ) : null}
      {landing.offer === "open-story" ? <OpenStoryAction storyId={storyId} /> : null}
      {landing.pr ? (
        <PrLink url={landing.pr.url} number={landing.pr.number} storyId={storyId} />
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
