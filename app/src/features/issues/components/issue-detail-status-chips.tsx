import { isArchived } from "@server/services/archived-visibility";
import type { IssueDetail } from "@server/schemas";
import { useIssuesWithArchived } from "../hooks/use-issues-with-archived";
import {
  cockpitLaunchOverlayForIssue,
  overlayCockpitLaunchAck,
} from "../lib/cockpit-launch-sync";
import { useCockpitLaunchStore } from "../store/use-cockpit-launch-store";
import {
  isStoryOnSupersededWorkRoot,
  isWorkRootSuperseded,
} from "../lib/derived";
import { RootAxisChips, StoryAxisChips } from "./axis-chips";
import { TaskStatusChips } from "./task-status-chips";

/** Kind-dispatched Foundations status chips for the detail header. */
export function IssueDetailStatusChips({
  issue,
  className,
}: {
  issue: IssueDetail;
  className?: string;
}) {
  const { data } = useIssuesWithArchived(isArchived(issue));
  const pending = useCockpitLaunchStore((s) => s.pending);
  const ack = useCockpitLaunchStore((s) => s.ack);
  const overlay = cockpitLaunchOverlayForIssue(issue.id, pending, ack);
  const derived = overlay
    ? overlayCockpitLaunchAck(
        data?.derived ?? {},
        data?.issues ?? [],
        overlay,
      )
    : data?.derived;

  if (issue.kind === "task") {
    return (
      <TaskStatusChips
        status={issue.status}
        behind={derived?.[issue.id]?.behind === true}
        className={className}
      />
    );
  }

  if (issue.kind === "story") {
    const state = derived?.[issue.id];
    const reviewStale = Boolean(issue.review && state?.reviewCurrent === false);
    return (
      <StoryAxisChips
        storyStatus={state?.storyStatus}
        review={issue.review}
        reviewStale={reviewStale}
        needsRebase={issue.needsRebase}
        retro={issue.retro}
        superseded={isStoryOnSupersededWorkRoot(issue, derived)}
        behind={state?.behind === true}
        className={className}
      />
    );
  }

  if (issue.kind === "root") {
    const state = derived?.[issue.id];
    return (
      <RootAxisChips
        rootStatus={state?.rootStatus}
        behind={state?.behind === true}
        superseded={isWorkRootSuperseded(state)}
        className={className}
      />
    );
  }

  return null;
}
