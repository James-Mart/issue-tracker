import type { IssueRecord } from "@server/schemas";
import type { FlowItem } from "../lib/flow";
import { FlowRow, type FlowRowProps } from "./flow-row";
import {
  StoryPushButton,
  StoryPushError,
  useStoryPush,
  type StoryPushWorktree,
} from "./story-push-control";

export type StoryFlowItem = FlowItem & {
  issue: Extract<IssueRecord, { kind: "story" }>;
};

function isStoryFlowItem(item: FlowItem): item is StoryFlowItem {
  return item.issue.kind === "story";
}

/** Narrow a Ready to land item to its Story record; fails loudly if the bucket invariant breaks. */
export function readyToLandStoryItem(item: FlowItem): StoryFlowItem {
  if (!isStoryFlowItem(item)) {
    throw new Error(`Cockpit Ready to land row ${item.issue.id} is not a Story`);
  }
  return item;
}

/** Ready to land Cockpit row with the shared Story push control and inline push error. */
export function ReadyToLandFlowRow({
  item,
  projectId,
  worktree,
  ...rowProps
}: Omit<FlowRowProps, "item"> & {
  item: StoryFlowItem;
  projectId: string;
  worktree: StoryPushWorktree | undefined;
}) {
  const story = item.issue;
  const push = useStoryPush({
    projectId,
    storyId: story.id,
    merged: story.merged,
    worktree,
  });

  return (
    <FlowRow
      {...rowProps}
      item={item}
      trailingActions={
        push.visible ? (
          <StoryPushButton storyId={story.id} push={push} />
        ) : undefined
      }
      below={<StoryPushError storyId={story.id} error={push.error} />}
    />
  );
}
