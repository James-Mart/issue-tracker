import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { isArchived } from "@server/services/archived-visibility";
import type { ReviewCommits, ReviewView } from "@server/schemas";
import { useIssueDetailQuery } from "@/features/issues/api/queries";
import {
  ContainingEffortCrumb,
  useContainingEffortId,
} from "@/features/issues/components/containing-effort-crumb";
import type { CommentThread } from "@/features/issues/lib/comment-threads";
import { effortStagePath } from "@/features/issues/lib/links";
import { projectHomePeerHref } from "@/features/issues/lib/project-home";
import { ReviewHeaderBody } from "./review-header-body";

export function StoryReviewHeader({
  projectId,
  storyId,
  storyBranchName,
  storyTitle,
  review,
  commits,
  merged,
  onOpenThread,
}: {
  projectId: string;
  storyId: string;
  storyBranchName?: string;
  storyTitle: string;
  review?: ReviewView;
  commits?: ReviewCommits;
  merged: boolean;
  onOpenThread?: (thread: CommentThread) => void;
}) {
  const story = useIssueDetailQuery(storyId);
  const storyArchived = story.data?.kind === "story" ? isArchived(story.data) : false;
  const effortId = useContainingEffortId(storyId, storyArchived);
  return (
    <header className="shrink-0" data-testid="story-review-header">
      <Link
        to={
          effortId
            ? effortStagePath(projectId, effortId, "workRoot")
            : projectHomePeerHref(projectId, "structure")
        }
        aria-label={effortId ? "Back to work root" : "Back to structure"}
        data-testid="review-back-to-home"
        className="mb-3 flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {effortId ? "Work root" : "Structure"}
      </Link>
      <p className="flex min-w-0 items-baseline gap-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-[hsl(var(--current))]">
        <ContainingEffortCrumb issueId={storyId} includeArchived={storyArchived} />
        <span className="shrink-0">Story review</span>
      </p>
      <ReviewHeaderBody
        projectId={projectId}
        storyId={storyId}
        storyBranchName={storyBranchName}
        title={storyTitle}
        review={review}
        commits={commits}
        merged={merged}
        onOpenThread={onOpenThread}
      />
    </header>
  );
}
