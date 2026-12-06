import { useMemo } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import type { IssueDetail, IssueRecord } from "@server/schemas";
import { taskHeadCommit } from "@server/services/commit-sha";
import { Rail, RailNode } from "@/components/ui/rail";
import { useIssuesWithArchived } from "../hooks/use-issues-with-archived";
import {
  type IssueBackLocationState,
  issueBackNavigateState,
} from "../lib/issue-back";
import { issuePath } from "../lib/links";
import { SETTINGS_HEADING_CLASS } from "./detail-section";
import { ModelBadge } from "./model-badge";
import {
  firstAppendedTaskId,
  storyTasksForRail,
  taskRailNodeState,
} from "../lib/story-task-rail";

type TaskRecord = Extract<IssueRecord, { kind: "task" }>;

function TaskRailLabel({
  task,
  projectId,
  showAppendedCaption,
}: {
  task: TaskRecord;
  projectId: string;
  showAppendedCaption: boolean;
}) {
  const location = useLocation();
  const linkState = issueBackNavigateState(
    location.pathname,
    location.search,
    (location.state as IssueBackLocationState | null)?.issueBackStack,
  );
  const shortSha = taskHeadCommit(task)?.slice(0, 7);

  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      {showAppendedCaption ? (
        <span
          className={SETTINGS_HEADING_CLASS}
          data-testid="story-task-rail-appended-caption"
        >
          Appended
        </span>
      ) : null}
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <Link
          to={issuePath(projectId, task.id)}
          state={linkState}
          className="truncate text-sm hover:underline"
        >
          {task.title}
        </Link>
        {task.resolvedModel ? <ModelBadge model={task.resolvedModel} /> : null}
        {shortSha ? (
          <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
            {shortSha}
          </span>
        ) : null}
      </span>
    </span>
  );
}

function StoryTaskRailView({
  issue,
  issues,
}: {
  issue: Extract<IssueDetail, { kind: "story" }>;
  issues: IssueRecord[];
}) {
  const { projectId = "" } = useParams();
  const tasks = useMemo(
    () => storyTasksForRail(issue.id, issues).filter((task) => !task.archived),
    [issue.id, issues],
  );
  const appendedBoundaryId = useMemo(
    () => firstAppendedTaskId(tasks),
    [tasks],
  );
  if (tasks.length === 0) return null;

  // A task on the spine is in-flight when an agent is actively working it.
  const live = tasks.some((task) => taskRailNodeState(task) === "in-flight");

  return (
    <Rail live={live} data-testid="story-task-rail">
      {tasks.map((task) => (
        <RailNode
          key={task.id}
          state={taskRailNodeState(task)}
          edge="solid"
          label={
            <TaskRailLabel
              task={task}
              projectId={projectId}
              showAppendedCaption={task.id === appendedBoundaryId}
            />
          }
        />
      ))}
    </Rail>
  );
}

/** Single-spine Rail of a Story's own ordered tasks (detail own-flow). */
export function StoryTaskRail({
  issue,
}: {
  issue: Extract<IssueDetail, { kind: "story" }>;
}) {
  const { data } = useIssuesWithArchived(true);
  const issues = useMemo(() => data?.issues ?? [], [data?.issues]);
  if (!data) return null;
  return (
    <StoryTaskRailView issue={issue} issues={issues} />
  );
}
