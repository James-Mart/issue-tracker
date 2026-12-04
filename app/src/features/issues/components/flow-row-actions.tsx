import { GitPullRequest } from "lucide-react";
import type { DerivedState, IssueRecord } from "@server/schemas";
import { Button } from "@/components/ui/button";
import type { FlowItem } from "../lib/flow";
import {
  isAwaitingStartStoryFlowItem,
  isParkedQueueWorkFlowItem,
  isPausedQueueWorkFlowItem,
  isReadyWorkFlowItem,
  isRunningQueueWorkFlowItem,
  isWaitingQueueWorkFlowItem,
} from "../lib/flow";
import { ImplementingFlowRowLaunch } from "./implementing-launch-control";
import { QueueDequeueControl } from "./queue-dequeue-control";
import { ParkedResumeControl, QueueParkControl } from "./queue-park-control";
import {
  QueuePauseControl,
  QueueResumeControl,
} from "./queue-pause-resume-control";
import { QueueDragHandle } from "./queue-reorder";
import { StackedStoryFlowRowStart } from "./stacked-story-start-action";

/** Inline cockpit row actions scoped to what each flow bucket can perform. */
export function FlowRowActions({
  item,
  issues = [],
  derived = {},
}: {
  item: FlowItem;
  issues?: IssueRecord[];
  derived?: Record<string, DerivedState>;
}) {
  const prUrl =
    item.issue.kind === "story" ? item.issue.prUrl : undefined;
  const awaitingStory = isAwaitingStartStoryFlowItem(item)
    ? item.issue
    : undefined;
  const readyWork = isReadyWorkFlowItem(item, issues, derived)
    ? item.issue
    : undefined;
  const waitingWork = isWaitingQueueWorkFlowItem(item) ? item.issue : undefined;
  const runningWork = isRunningQueueWorkFlowItem(item) ? item.issue : undefined;
  const pausedWork = isPausedQueueWorkFlowItem(item) ? item.issue : undefined;
  const parkedWork = isParkedQueueWorkFlowItem(item) ? item.issue : undefined;

  return (
    <>
      {runningWork ? <QueuePauseControl issueId={runningWork.id} /> : null}
      {pausedWork ? (
        <>
          <QueueResumeControl issue={pausedWork} />
          <QueueParkControl issueId={pausedWork.id} />
        </>
      ) : null}
      {parkedWork ? (
        <>
          <ParkedResumeControl
            issueId={parkedWork.id}
            testId="flow-row-parked-resume"
          />
          <QueueDequeueControl issue={parkedWork} />
        </>
      ) : null}
      {waitingWork ? (
        <>
          <QueueDragHandle
            issueId={waitingWork.id}
            projectId={waitingWork.partOf}
          />
          <QueueDequeueControl issue={waitingWork} />
        </>
      ) : null}
      {awaitingStory ? <StackedStoryFlowRowStart story={awaitingStory} /> : null}
      {readyWork ? <ImplementingFlowRowLaunch issue={readyWork} /> : null}
      {prUrl ? (
        <Button asChild variant="default" size="icon-sm">
          <a
            href={prUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="Open PR"
            title="Open PR"
          >
            <GitPullRequest className="h-3.5 w-3.5" />
          </a>
        </Button>
      ) : null}
    </>
  );
}
