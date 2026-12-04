import type { DerivedState, IssueRecord } from "@server/schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useStartStackedStory } from "../api/mutations";
import { QUIET_LINK } from "./effort-story-landing";

type StoryIdentity = Pick<Extract<IssueRecord, { kind: "story" }>, "id">;
type StartState = Pick<DerivedState, "awaitingStart" | "startRequested">;

function StartStoryButton({
  storyId,
  quiet,
  testId,
}: {
  storyId: string;
  quiet: boolean;
  testId?: string;
}) {
  const startStory = useStartStackedStory();
  return (
    <Button
      type="button"
      variant={quiet ? "link" : "default"}
      size="sm"
      className={quiet ? QUIET_LINK : undefined}
      disabled={startStory.isPending}
      aria-busy={startStory.isPending || undefined}
      data-testid={testId ?? `stacked-story-start-${storyId}`}
      onClick={() => startStory.mutate(storyId)}
    >
      Start
    </Button>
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
  if (state?.awaitingStart) {
    return (
      <StartStoryButton
        storyId={story.id}
        quiet={quiet}
        testId={testId}
      />
    );
  }

  if (state?.startRequested) {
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

  return null;
}
