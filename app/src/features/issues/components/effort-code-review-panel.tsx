import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import type { DerivedState, IssueRecord } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import type { PrFacts, PrUnavailable } from "@server/services/delivery";
import { githubPullRequestUrl } from "@server/services/github-pr-url";
import { ShellInlineFault } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { Rail, RailNode, type RailNodeState } from "@/components/ui/rail";
import type { StoryReviewActions } from "@/features/reviews/hooks/use-open-or-create-story-review";
import { reviewIssuePath } from "@/features/reviews/lib/links";
import { useMergeStory } from "../api/mutations";
import { useIssuesQuery, useProjectPullRequestsQuery } from "../api/queries";
import { issuesById, storiesOnRoot } from "../lib/build-tree";
import type { LifecycleWait } from "../lib/effort-lifecycle";
import { mergeControlFor } from "../lib/merge-control";
import { isPrUnavailable, isUnknownMergeable } from "../lib/pr-facts";
import { pullRequestSummary } from "../lib/pull-request-summary";
import { waitedStoryId } from "../lib/waited-story";
import { usePollUnknownMergeable } from "../hooks/use-poll-unknown-mergeable";
import { IssueLink } from "./issue-link";
import { StageBody, type StageBodyProps } from "./effort-later-stage-panels";
import { MergePrDialog } from "./merge-pr-dialog";

type StoryRecord = Extract<IssueRecord, { kind: "story" }>;

const QUIET_LINK = "h-auto px-0 py-0 text-sm font-normal";

/** Policies whose Stories code review lists. The others merge on their own. */
function isReviewedPolicy(policy: DerivedState["mergePolicy"]): boolean {
  return policy === "manual" || policy === "pull-request";
}

/** Amber on the waited Story, the merged colour once merged, hollow otherwise. */
function codeReviewRailState(
  story: StoryRecord,
  neededOn: string | undefined,
  derived: DerivedState | undefined,
): RailNodeState {
  if (story.id === neededOn) return "needs-attention";
  if (story.merged || derived?.storyStatus === "merged") return "merged";
  return "ready";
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
  if (story.merged) return "none";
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
      Open review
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

function StoryRow({
  story,
  projectId,
  neededOn,
  derived,
  entry,
  prsPending,
  prsFailed,
  reviewId,
  openPending,
  onOpenReview,
  onMerge,
}: {
  story: StoryRecord;
  projectId: string;
  neededOn: string | undefined;
  derived: DerivedState | undefined;
  entry: PrFacts | PrUnavailable | undefined;
  prsPending: boolean;
  prsFailed: boolean;
  reviewId: string | undefined;
  openPending: boolean;
  onOpenReview: (newTab: boolean) => void;
  onMerge: (storyId: string) => void;
}) {
  const offer = landingOffer(story, derived?.mergePolicy, entry, prsPending, prsFailed);
  const facts = entry && !isPrUnavailable(entry) ? entry : undefined;
  const number = facts?.number ?? (story.prUrl ? githubPullRequestUrl(story.prUrl)?.number : undefined);
  const state = codeReviewRailState(story, neededOn, derived);
  return (
    <RailNode
      state={state}
      edge="solid"
      className="items-center"
      data-testid={`effort-code-review-story-${story.id}`}
      data-rail-state={state}
    >
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <IssueLink
            id={story.id}
            className="min-w-0 break-words text-sm font-medium text-foreground hover:underline"
          >
            {story.title}
          </IssueLink>
          <OpenReviewAction
            projectId={projectId}
            storyId={story.id}
            reviewId={reviewId}
            pending={openPending}
            onOpen={onOpenReview}
          />
          {offer === "merge" || offer === "auto" ? (
            <QuietMergeButton storyId={story.id} auto={offer === "auto"} onMerge={onMerge} />
          ) : null}
          {offer === "open-story" ? <OpenStoryAction storyId={story.id} /> : null}
          {story.prUrl ? (
            <PrLink url={facts?.url ?? story.prUrl} number={number} storyId={story.id} />
          ) : null}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">{story.id}</span>
      </span>
    </RailNode>
  );
}

/** The Story page's merge confirmation, opened from a code-review Merge button. */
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

/** One confirmation for Merge from the strip or any code-review row. */
export function useStoryMergeConfirm(projectId: string) {
  const [storyId, setStoryId] = useState<string | undefined>();
  const close = useCallback(() => setStoryId(undefined), []);
  const dialog = storyId ? (
    <StoryMergeConfirm storyId={storyId} projectId={projectId} onClose={close} />
  ) : null;
  return { requestMerge: setStoryId, dialog };
}

function codeReviewRows({
  stage,
  rootId,
  listError,
  listReady,
  stories,
  projectId,
  neededOn,
  derived,
  prs,
  reviews,
  onMergeStory,
}: {
  stage: StageBodyProps["stage"];
  rootId: string | undefined;
  listError: Error | null;
  listReady: boolean;
  stories: StoryRecord[];
  projectId: string;
  neededOn: string | undefined;
  derived: Record<string, DerivedState> | undefined;
  prs: { data?: { prs: Record<string, PrFacts | PrUnavailable> }; isPending: boolean; isError: boolean };
  reviews: StoryReviewActions;
  onMergeStory: (storyId: string) => void;
}): ReactNode {
  if (stage.state === "skipped") return null;
  if (listError) {
    return <ShellInlineFault message={listError.message} hint="Reload the page or try again in a moment." />;
  }
  if (!listReady) {
    return rootId ? (
      <p role="status" className="font-mono text-[11px] text-muted-foreground">
        Loading Stories…
      </p>
    ) : null;
  }
  if (stories.length === 0 || !derived) return null;
  return (
    <Rail className="mt-1" data-testid="effort-code-review-rail">
      {stories.map((story) => (
        <StoryRow
          key={story.id}
          story={story}
          projectId={projectId}
          neededOn={neededOn}
          derived={derived[story.id]}
          entry={prs.data?.prs[story.id]}
          prsPending={prs.isPending}
          prsFailed={prs.isError}
          reviewId={reviews.reviewFor(story.id)?.id}
          openPending={reviews.pendingStoryId === story.id}
          onOpenReview={(newTab) => reviews.openReview(story.id, newTab)}
          onMerge={onMergeStory}
        />
      ))}
    </Rail>
  );
}

/**
 * Code review for the open root, or the latest merged root when none is
 * open: Stories that need a human merge, with the actions the Story page
 * would offer.
 */
export function EffortCodeReviewPanel({
  effort,
  stage,
  actions,
  wait,
  reviews,
  onMergeStory,
}: StageBodyProps & {
  effort: EffortDetail;
  wait: LifecycleWait | undefined;
  reviews: StoryReviewActions;
  onMergeStory: (storyId: string) => void;
}) {
  const projectId = effort.partOf;
  const rootId = effort.lifecycle.root?.id;
  const list = useIssuesQuery("include");
  const prs = useProjectPullRequestsQuery(projectId);
  const issues = list.data?.issues;
  const byId = useMemo(() => issuesById(issues ?? []), [issues]);
  const stories = useMemo(() => {
    if (!issues || !rootId) return [];
    return storiesOnRoot(issues, rootId).filter((story) =>
      isReviewedPolicy(list.data?.derived[story.id]?.mergePolicy),
    );
  }, [issues, rootId, list.data?.derived]);
  usePollUnknownMergeable(
    projectId,
    stories.some((story) => isUnknownMergeable(prs.data?.prs[story.id])),
  );

  return (
    <StageBody stage={stage} actions={actions}>
      {codeReviewRows({
        stage,
        rootId,
        listError: list.error,
        listReady: list.data !== undefined,
        stories,
        projectId,
        neededOn: waitedStoryId(wait, byId),
        derived: list.data?.derived,
        prs,
        reviews,
        onMergeStory,
      })}
    </StageBody>
  );
}
