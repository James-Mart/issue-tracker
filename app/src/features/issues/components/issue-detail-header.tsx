import { useMemo } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ChevronRight, MoreHorizontal } from "lucide-react";
import { isArchived } from "@server/services/archived-visibility";
import type { IssueDetail, ProjectLabel } from "@server/schemas";
import { useProjectEffortsQuery } from "../api/queries";
import { useIssuesWithArchived } from "../hooks/use-issues-with-archived";
import { containingEffortId, issuesById } from "../lib/build-tree";
import {
  issueBackNavigateState,
  type IssueBackLocationState,
} from "../lib/issue-back";
import { issuePath } from "../lib/links";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { KIND_LABEL } from "../lib/kind";
import { IssueArchiveDeleteMenuItems } from "./issue-archive-delete-menu-items";
import { CommentsAnchor } from "./comments/comments-anchor";
import { IssueBadges } from "./issue-badges";
import { IssueDetailStatusChips } from "./issue-detail-status-chips";
import { IssueTitleField } from "./issue-title-field";
import { ProjectLabelChips } from "./project-label-chips";
import { CopyTextButton } from "./copy-text-button";

function CopyIssueIdButton({ id }: { id: string }) {
  return (
    <CopyTextButton
      text={id}
      label="Copy id"
      className="shrink-0 text-muted-foreground"
    />
  );
}

function useContainingEffortId(issue: IssueDetail): string | null {
  const { data } = useIssuesWithArchived(isArchived(issue));
  return useMemo(() => {
    if (issue.kind === "root") return issue.effort;
    if (issue.kind !== "story" && issue.kind !== "task") return null;
    return containingEffortId(issue.id, issuesById(data?.issues ?? []));
  }, [issue, data?.issues]);
}

/** Link to the Effort a work root, Story, or Task sits under; empty for other kinds. */
function ContainingEffortCrumb({ issue }: { issue: IssueDetail }) {
  const { projectId = "" } = useParams();
  const location = useLocation();
  const effortId = useContainingEffortId(issue);
  const { data } = useProjectEffortsQuery(projectId, true);
  if (!effortId || !projectId) return null;
  const title =
    data?.efforts.find((effort) => effort.id === effortId)?.title ?? effortId;
  const navigateState = issueBackNavigateState(
    location.pathname,
    location.search,
    (location.state as IssueBackLocationState | null)?.issueBackStack,
  );
  return (
    <>
      <Link
        to={issuePath(projectId, effortId)}
        state={navigateState}
        className="min-w-0 truncate font-sans text-xs font-normal normal-case tracking-normal text-muted-foreground hover:text-foreground hover:underline"
        data-testid="issue-detail-effort-link"
      >
        {title}
      </Link>
      <ChevronRight
        aria-hidden
        className="h-3 w-3 shrink-0 self-center text-muted-foreground"
      />
    </>
  );
}

/**
 * Mainline detail header: kind eyebrow, title, Foundations status chips,
 * comments anchor (warn when flagged), labels, badges, and a quiet overflow menu.
 */
export function IssueDetailHeader({
  issue,
  catalog,
}: {
  issue: IssueDetail;
  catalog: ProjectLabel[];
}) {
  // Stories carry review/retro on axis chips — keep badges compact to avoid dupes.
  const badgesCompact = issue.kind === "story";

  return (
    <header className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="flex min-w-0 items-baseline gap-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-[hsl(var(--current))]">
          <ContainingEffortCrumb issue={issue} />
          <span className="shrink-0">{KIND_LABEL[issue.kind]}</span>
        </p>
        <IssueTitleField issue={issue} />
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="inline-flex items-center gap-0.5">
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {issue.id}
            </span>
            <CopyIssueIdButton id={issue.id} />
          </span>
          <CommentsAnchor issue={issue} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <IssueDetailStatusChips issue={issue} />
          <ProjectLabelChips issue={issue} catalog={catalog} />
          <IssueBadges issue={issue} compact={badgesCompact} />
        </div>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-muted-foreground"
            title="Issue actions"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <IssueArchiveDeleteMenuItems issue={issue} />
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
