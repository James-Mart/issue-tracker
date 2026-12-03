import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { GitHubReviewBody, GitHubReviewEvent } from "@server/schemas";
import { isInclusionThreadEvent } from "@server/schemas/thread-inclusion";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { changedFileRowClass } from "@/features/issues/components/changed-file-row";
import { usePostThreadEvent } from "@/features/issues/api/mutations";
import { ThreadInclusionToggle } from "@/features/issues/components/comments/thread-inclusion-toggle";
import type { CommentThread } from "@/features/issues/lib/comment-threads";
import { cn } from "@/lib/utils/cn";
import { commentsToPostToGitHub } from "../lib/review-github-post";
import {
  commentsToPostLabel,
  NO_COMMENTS_TO_POST,
  NO_THREADS_INCLUDED,
  notIncludedLabel,
  threadsToSubmitLabel,
} from "../lib/review-submission-ui";
import { reviewThreadExcerpt, reviewThreadLocation } from "../lib/review-thread-label";
import {
  GitHubReviewFields,
  githubSummaryRequired,
  SegmentedChoice,
  type SubmitDestination,
} from "./review-submit-github-fields";

type InclusionEvents = Pick<
  ReturnType<typeof usePostThreadEvent>,
  "isPending" | "variables" | "mutate"
>;

function SubmitDialogThreadRow({
  thread,
  events,
}: {
  thread: CommentThread;
  events: InclusionEvents;
}) {
  const pending =
    events.isPending &&
    events.variables?.threadId === thread.root.id &&
    events.variables.event !== undefined &&
    isInclusionThreadEvent(events.variables.event);
  return (
    <li
      data-thread-id={thread.root.id}
      className="flex min-w-0 items-start gap-2 rounded-md border border-border bg-card px-3 py-2"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="break-all font-mono text-xs tabular-nums text-muted-foreground">
          {reviewThreadLocation(thread.root.anchor)}
        </span>
        <span className="line-clamp-2 text-sm text-foreground">
          {reviewThreadExcerpt(thread.root.body)}
        </span>
      </span>
      <ThreadInclusionToggle
        included={thread.included}
        pending={pending}
        onToggle={() =>
          events.mutate({
            threadId: thread.root.id,
            event: thread.included ? "excluded" : "included",
          })
        }
      />
    </li>
  );
}

function SubmitThreadList({
  threads,
  events,
  testId,
  labelledBy,
}: {
  threads: readonly CommentThread[];
  events: InclusionEvents;
  testId: string;
  labelledBy: string;
}) {
  return (
    <ul
      aria-labelledby={labelledBy}
      data-testid={testId}
      className="m-0 flex list-none flex-col gap-2 p-0"
    >
      {threads.map((thread) => (
        <SubmitDialogThreadRow key={thread.root.id} thread={thread} events={events} />
      ))}
    </ul>
  );
}

function NotIncludedSection({
  threads,
  events,
  forceOpen,
}: {
  threads: readonly CommentThread[];
  events: InclusionEvents;
  /** Nothing is included, so the toggles this section holds stay in view. */
  forceOpen: boolean;
}) {
  const [open, setOpen] = useState(false);
  const expanded = forceOpen || open;
  const panelId = "submit-review-not-included-threads";
  return (
    <details open={expanded} className="group rounded-md border border-border bg-card">
      <summary
        aria-expanded={expanded}
        aria-controls={panelId}
        id="submit-review-not-included"
        data-testid="submit-review-not-included"
        className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-3 marker:content-none hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
        onClick={(event) => {
          event.preventDefault();
          if (!forceOpen) setOpen((current) => !current);
        }}
      >
        <ChevronRight
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform group-open:rotate-90"
        />
        <span className="text-sm text-foreground">{notIncludedLabel(threads.length)}</span>
      </summary>
      {expanded ? (
        <div id={panelId} className="border-t border-border p-2">
          <SubmitThreadList
            threads={threads}
            events={events}
            testId="submit-review-not-included-threads"
            labelledBy="submit-review-not-included"
          />
        </div>
      ) : null}
    </details>
  );
}

function ThreadsToSubmit({
  included,
  notIncluded,
  reviewId,
  heading,
  emptyText,
}: {
  included: readonly CommentThread[];
  notIncluded: readonly CommentThread[];
  reviewId: string;
  heading: string;
  emptyText: string;
}) {
  const events = usePostThreadEvent(reviewId);
  return (
    <div className="flex flex-col gap-2">
      <p id="submit-review-threads-label" className="text-sm font-medium leading-none text-foreground">
        {heading}
      </p>
      {included.length === 0 ? (
        <p
          data-testid="submit-review-threads-empty"
          className="rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground"
        >
          {emptyText}
        </p>
      ) : (
        <SubmitThreadList
          threads={included}
          events={events}
          testId="submit-review-threads"
          labelledBy="submit-review-threads-label"
        />
      )}
      {notIncluded.length > 0 ? (
        <NotIncludedSection
          threads={notIncluded}
          events={events}
          forceOpen={included.length === 0}
        />
      ) : null}
    </div>
  );
}

export function SubmitReviewDialog({
  open,
  reviewId,
  includedThreads,
  notIncludedThreads,
  agentsAvailable,
  hasPullRequest,
  githubPending,
  onOpenChange,
  onSubmit,
  onPostToGitHub,
}: {
  open: boolean;
  reviewId: string;
  includedThreads: readonly CommentThread[];
  notIncludedThreads: readonly CommentThread[];
  /** False when the review has no open Story for agents to task. */
  agentsAvailable: boolean;
  /** The review has a pull request, so its threads can post there instead. */
  hasPullRequest: boolean;
  githubPending: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
  onPostToGitHub: (body: GitHubReviewBody) => void;
}) {
  const [destination, setDestination] = useState<SubmitDestination>("agents");
  const [event, setEvent] = useState<GitHubReviewEvent>("COMMENT");
  const [summary, setSummary] = useState("");
  const chosenDestination = agentsAvailable ? destination : "github";
  const toGitHub = hasPullRequest && chosenDestination === "github";
  const postable: CommentThread[] = [];
  let commentCount = 0;
  for (const thread of includedThreads) {
    const comments = commentsToPostToGitHub(thread.root, thread.replies).length;
    if (comments === 0) continue;
    postable.push(thread);
    commentCount += comments;
  }
  const summaryMissing =
    githubSummaryRequired(event, commentCount) && summary.trim().length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="submit-review-dialog"
        aria-describedby={undefined}
        className="flex max-h-[min(calc(100dvh-2rem),40rem)] flex-col overflow-hidden"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>Submit review</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain">
          {hasPullRequest ? (
            <SegmentedChoice
              label="Submit to"
              options={[
                { value: "agents", label: "Local agents", disabled: !agentsAvailable },
                { value: "github", label: "GitHub" },
              ]}
              value={chosenDestination}
              onChange={setDestination}
              testId="submit-review-destination"
            />
          ) : null}
          {toGitHub ? (
            <GitHubReviewFields
              event={event}
              summary={summary}
              commentCount={commentCount}
              onEventChange={setEvent}
              onSummaryChange={setSummary}
            />
          ) : null}
          <ThreadsToSubmit
            included={toGitHub ? postable : includedThreads}
            notIncluded={notIncludedThreads}
            reviewId={reviewId}
            heading={
              toGitHub ? commentsToPostLabel(commentCount) : threadsToSubmitLabel(includedThreads.length)
            }
            emptyText={toGitHub ? NO_COMMENTS_TO_POST : NO_THREADS_INCLUDED}
          />
        </div>
        <DialogFooter className="shrink-0 border-t border-border pt-3">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {toGitHub ? (
            <Button
              type="button"
              variant="primary"
              data-testid="submit-review-github-confirm"
              disabled={summaryMissing || githubPending}
              onClick={() =>
                onPostToGitHub({
                  event,
                  ...(summary.trim() ? { summary: summary.trim() } : {}),
                })
              }
            >
              Post to GitHub
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              data-testid="submit-review-confirm"
              disabled={!agentsAvailable || includedThreads.length === 0}
              onClick={onSubmit}
            >
              Submit review
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
