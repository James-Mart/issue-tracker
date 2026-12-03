import { useMemo } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { useProjectEffortsQuery } from "../api/queries";
import { useIssuesWithArchived } from "../hooks/use-issues-with-archived";
import { containingEffortId, issuesById } from "../lib/build-tree";
import {
  issueBackNavigateState,
  type IssueBackLocationState,
} from "../lib/issue-back";
import { issuePath } from "../lib/links";

/**
 * Eyebrow lead-in linking the Effort that `issueId` (a work root, Story, or
 * Task) sits under, followed by a chevron. Renders nothing when there is none.
 * Pass `includeArchived` when the issue is archived so its ancestors resolve,
 * and `effortId` when it is already known (a work root) to skip the walk.
 */
export function ContainingEffortCrumb({
  issueId,
  includeArchived,
  effortId: knownEffortId,
}: {
  issueId: string;
  includeArchived: boolean;
  effortId?: string;
}) {
  const { projectId = "" } = useParams();
  const location = useLocation();
  const { data: list } = useIssuesWithArchived(includeArchived);
  const effortId = useMemo(() => {
    if (knownEffortId) return knownEffortId;
    return issueId
      ? containingEffortId(issueId, issuesById(list?.issues ?? []))
      : null;
  }, [knownEffortId, issueId, list?.issues]);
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
        data-testid="containing-effort-link"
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
