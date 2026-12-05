import { useState, type ReactNode } from "react";
import { Loader2, RefreshCw, ScanSearch } from "lucide-react";
import { Link } from "react-router-dom";
import type { ReviewView } from "@server/schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CommentThread } from "@/features/issues/lib/comment-threads";
import { effortStagePath } from "@/features/issues/lib/links";
import {
  useArchiveReview,
  usePostGitHubReview,
  useReopenReview,
  useRetryOpenReviewSubmissions,
  useRunCodeReviewer,
  useSubmitReview,
} from "../api/mutations";
import type { ReviewSubmitHeader, ReviewTaskingStatus } from "../lib/review-submission-ui";
import { storyAppendActions } from "@/features/issues/lib/story-append-actions";
import { ReviewFollowUpEffortButton } from "./review-follow-up-effort-button";
import { SubmitReviewDialog } from "./review-submit-dialog";

function ReviewStatusAction({
  projectId,
  review,
}: {
  projectId: string;
  review: ReviewView;
}) {
  const archive = useArchiveReview(projectId);
  const reopen = useReopenReview(projectId);
  if (review.status === "archived") {
    return (
      <Button
        type="button"
        size="sm"
        className="shrink-0"
        disabled={reopen.isPending}
        onClick={() => reopen.mutate(review.id)}
      >
        Reopen
      </Button>
    );
  }
  return (
    <Button
      type="button"
      size="sm"
      className="shrink-0"
      disabled={archive.isPending}
      onClick={() => archive.mutate(review.id)}
    >
      Archive
    </Button>
  );
}

const TASKING_STATUS_CLASS = "h-8 gap-1.5 px-3 touch:h-11";

function InProgressStatusBadge({
  label,
  className,
  testId,
}: {
  label: string;
  className?: string;
  testId?: string;
}) {
  return (
    <Badge
      variant="inProgress"
      className={className ? `${TASKING_STATUS_CLASS} ${className}` : TASKING_STATUS_CLASS}
      data-testid={testId}
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden />
      {label}
    </Badge>
  );
}

/**
 * Starts a code reviewer run over the whole diff, or shows the in-flight badge
 * in the same slot while a run is live.
 */
function RunCodeReviewerAction({
  projectId,
  review,
  onOpenRun,
}: {
  projectId: string;
  review: ReviewView;
  onOpenRun: (conversationId: string) => void;
}) {
  const run = useRunCodeReviewer(projectId);
  if (review.codeReview?.status === "running") {
    const { conversationId } = review.codeReview;
    return (
      <button
        type="button"
        className="shrink-0 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Reviewing diff…: open code reviewer run in Activity"
        data-testid="review-code-review-running"
        onClick={() => onOpenRun(conversationId)}
      >
        <InProgressStatusBadge
          label="Reviewing diff…"
          className="hover:border-[hsl(var(--current)/0.45)]"
        />
      </button>
    );
  }
  return (
    <Button
      type="button"
      size="sm"
      className="shrink-0"
      disabled={run.isPending}
      data-testid="run-code-reviewer"
      onClick={() => run.mutate(review.id)}
    >
      <ScanSearch aria-hidden />
      Run code reviewer
    </Button>
  );
}

/** In-flight phases spin. The outline gate waits on the human, so it links there instead. */
function TaskingStatus({
  projectId,
  status,
}: {
  projectId: string;
  status: ReviewTaskingStatus;
}) {
  if (status.gateOutlineId) {
    return (
      <Link
        to={effortStagePath(projectId, status.gateOutlineId, "outline")}
        className="rounded-md hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${status.label}: open the Effort's Outline stage`}
        data-testid="review-outline-gate-link"
      >
        <Badge
          variant="warn"
          className={`${TASKING_STATUS_CLASS} hover:border-[hsl(var(--rail-lit))]`}
          data-testid="review-tasking-status"
          role="status"
          aria-live="polite"
        >
          {status.label}
        </Badge>
      </Link>
    );
  }
  return <InProgressStatusBadge label={status.label} testId="review-tasking-status" />;
}

function RetryAction({
  disabled,
  describedBy,
  onRetry,
}: {
  disabled: boolean;
  describedBy: string | undefined;
  onRetry: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      className="shrink-0"
      disabled={disabled}
      aria-describedby={describedBy}
      data-testid="review-submission-retry"
      onClick={onRetry}
    >
      <RefreshCw aria-hidden />
      Retry
    </Button>
  );
}

function SubmitAction({
  header,
  hasPullRequest,
  submitPending,
  describedBy,
  onOpen,
}: {
  header: ReviewSubmitHeader;
  /** A GitHub review can approve with no threads, so zero ready threads still opens the dialog. */
  hasPullRequest: boolean;
  submitPending: boolean;
  describedBy: string | undefined;
  onOpen: () => void;
}) {
  const submit = header.submit;
  if (!submit) return null;
  const githubOpen =
    hasPullRequest && submit.reason === undefined && submit.readyCount !== undefined;
  return (
    <Button
      type="button"
      size="sm"
      variant="primary"
      className="shrink-0"
      disabled={(submit.disabled && !githubOpen) || submitPending}
      aria-describedby={describedBy}
      data-testid="submit-review"
      data-ready-count={submit.readyCount ?? ""}
      onClick={onOpen}
    >
      {submit.label}
    </Button>
  );
}

export function ReviewSubmitActions({
  projectId,
  review,
  header,
  submissionThreads,
  storyOpen,
  onAcknowledge,
  onAcknowledgeEnd,
  onRetryStart,
  onRetryEnd,
  onOpenCodeReviewRun,
  trailing,
}: {
  projectId: string;
  review: ReviewView;
  header: ReviewSubmitHeader;
  /** Included and held-back threads; undefined until comments load. */
  submissionThreads:
    | { included: readonly CommentThread[]; notIncluded: readonly CommentThread[] }
    | undefined;
  /** False when the source Story is merged. */
  storyOpen: boolean;
  onAcknowledge: () => void;
  onAcknowledgeEnd: () => void;
  onRetryStart: (submissionIds: readonly string[]) => void;
  onRetryEnd: () => void;
  onOpenCodeReviewRun: (conversationId: string) => void;
  trailing?: ReactNode;
}) {
  const submit = useSubmitReview(projectId);
  const postToGitHub = usePostGitHubReview(projectId, review.id);
  const retry = useRetryOpenReviewSubmissions(projectId);
  const [dialogOpen, setDialogOpen] = useState(false);
  // Remounts the dialog after a GitHub post so its summary and choices start fresh.
  const [dialogKey, setDialogKey] = useState(0);
  const hasPullRequest = Boolean(review.pr?.url ?? review.prUrl);

  const reason = header.submit?.reason ?? header.retry?.reason;
  const describedBy = reason ? "review-submit-merged-reason" : undefined;
  const retryAction = header.retry;
  const followUp = storyAppendActions({
    merged: !storyOpen,
  });
  const showFollowUp = Boolean(
    review.story && storyOpen && review.status !== "archived",
  );

  return (
    <div
      data-testid="review-header-actions"
      className="ml-auto flex max-w-full flex-col items-end gap-1"
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        {retryAction ? (
          <RetryAction
            disabled={retryAction.disabled || retry.isPending}
            describedBy={describedBy}
            onRetry={() => {
              onRetryStart(retryAction.submissionIds);
              retry.mutate(review.id, {
                onSuccess: () => onRetryEnd(),
                onError: () => onRetryEnd(),
              });
            }}
          />
        ) : null}
        {header.tasking ? <TaskingStatus projectId={projectId} status={header.tasking} /> : null}
        {showFollowUp && followUp.addEffort ? (
          <ReviewFollowUpEffortButton projectId={projectId} />
        ) : null}
        <SubmitAction
          header={header}
          hasPullRequest={hasPullRequest}
          submitPending={submit.isPending || postToGitHub.isPending}
          describedBy={describedBy}
          onOpen={() => setDialogOpen(true)}
        />
        <ReviewStatusAction projectId={projectId} review={review} />
        {review.status === "archived" ? null : (
          <RunCodeReviewerAction
            projectId={projectId}
            review={review}
            onOpenRun={onOpenCodeReviewRun}
          />
        )}
        {trailing}
      </div>
      {header.submit && submissionThreads ? (
        <SubmitReviewDialog
          key={dialogKey}
          open={dialogOpen}
          reviewId={review.id}
          includedThreads={submissionThreads.included}
          notIncludedThreads={submissionThreads.notIncluded}
          agentsAvailable={Boolean(review.story) && storyOpen}
          hasPullRequest={hasPullRequest}
          githubPending={postToGitHub.isPending}
          onOpenChange={setDialogOpen}
          onPostToGitHub={(body) =>
            postToGitHub.mutate(body, {
              onSuccess: () => {
                setDialogOpen(false);
                setDialogKey((key) => key + 1);
              },
            })
          }
          onSubmit={() => {
            setDialogOpen(false);
            onAcknowledge();
            submit.mutate(
              { reviewId: review.id },
              {
                onSuccess: () => {
                  onAcknowledgeEnd();
                },
                onError: () => {
                  onAcknowledgeEnd();
                  setDialogOpen(true);
                },
              },
            );
          }}
        />
      ) : null}
      {reason ? (
        <p
          id="review-submit-merged-reason"
          data-testid="review-submit-merged"
          className="max-w-64 text-right text-xs text-muted-foreground"
        >
          {reason}
        </p>
      ) : null}
    </div>
  );
}
