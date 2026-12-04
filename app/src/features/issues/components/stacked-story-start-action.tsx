import { Loader2, Play } from "lucide-react";
import type { DerivedState, IssueRecord } from "@server/schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useStartStackedStory } from "../api/mutations";
import { QUIET_LINK } from "./effort-story-landing";

type StoryIdentity = Pick<Extract<IssueRecord, { kind: "story" }>, "id">;
type StartState = Pick<DerivedState, "awaitingStart" | "startRequested">;

/** True when the shared stacked-story start control renders Start or Queued. */
export function stackedStoryStartVisible(
  state: StartState | undefined,
): boolean {
  return Boolean(state?.awaitingStart || state?.startRequested);
}

function StartStoryButton({
  storyId,
  variant,
  size,
  className,
  testId,
  iconOnly = false,
}: {
  storyId: string;
  variant: "default" | "link";
  size: "sm" | "icon-sm";
  className?: string;
  testId?: string;
  iconOnly?: boolean;
}) {
  const startStory = useStartStackedStory();
  const busy = startStory.isPending;
  const resolvedTestId = testId ?? `stacked-story-start-${storyId}`;
  const label = busy ? "Starting" : "Start";

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      title={iconOnly ? label : undefined}
      aria-label={iconOnly ? label : undefined}
      aria-busy={busy || undefined}
      data-testid={
        iconOnly && busy ? `${resolvedTestId}-pending` : resolvedTestId
      }
      disabled={busy}
      onClick={() => {
        if (busy) return;
        startStory.mutate(storyId);
      }}
    >
      {iconOnly ? (
        busy ? (
          <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
        ) : (
          <Play className="h-3.5 w-3.5" />
        )
      ) : (
        "Start"
      )}
    </Button>
  );
}

/** Icon-only Start control for an awaitingStart stacked Story Cockpit row. */
export function StackedStoryFlowRowStart({
  story,
  testId = "flow-row-start",
}: {
  story: StoryIdentity;
  testId?: string;
}) {
  return (
    <StartStoryButton
      storyId={story.id}
      variant="default"
      size="icon-sm"
      testId={testId}
      iconOnly
    />
  );
}

/** Shared kick-off control for a stacked Story. */
export function StackedStoryStartAction({
  story,
  state,
  quiet = false,
  testId,
  queuedTestId,
}: {
  story: StoryIdentity;
  state: StartState | undefined;
  /** Matches the Effort Story rail's quiet link-styled row actions. */
  quiet?: boolean;
  testId?: string;
  queuedTestId?: string;
}) {
  if (!stackedStoryStartVisible(state)) {
    return null;
  }

  if (state?.awaitingStart) {
    return (
      <StartStoryButton
        storyId={story.id}
        variant={quiet ? "link" : "default"}
        size="sm"
        className={quiet ? QUIET_LINK : undefined}
        testId={testId}
      />
    );
  }

  const queuedId = queuedTestId ?? `stacked-story-queued-${story.id}`;
  if (quiet) {
    return (
      <span
        className="text-sm text-muted-foreground"
        data-testid={queuedId}
      >
        Queued
      </span>
    );
  }
  return (
    <Badge variant="secondary" data-testid={queuedId}>
      Queued
    </Badge>
  );
}
