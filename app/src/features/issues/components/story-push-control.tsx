import { useCallback } from "react";
import type { DerivedWorktree } from "@server/schemas";
import { ShellInlineFault } from "@/app/shell-state";
import { Button, type ButtonProps } from "@/components/ui/button";
import { ApiError } from "@/lib/api/errors";
import { cn } from "@/lib/utils/cn";
import { usePushStory } from "../api/mutations";
import { ActionWithDisabledReason, QUIET_LINK } from "./quiet-row-action";

export type StoryPushWorktree = Pick<
  DerivedWorktree,
  "unpushedCommitCount" | "pushBlockedByStoryId"
>;

export type StoryPushState =
  | { visible: false }
  | {
      visible: true;
      unpushedCommitCount: number;
      blockedByStoryId?: string;
      disabledReason?: string;
    };

/** Derive push-control visibility and ancestor block from Story + branch state. */
export function storyPushState(
  story: { merged: boolean } | undefined,
  worktree: StoryPushWorktree | undefined,
): StoryPushState {
  if (!story || story.merged) return { visible: false };
  const count = worktree?.unpushedCommitCount ?? 0;
  if (count <= 0) return { visible: false };
  const blockedByStoryId = worktree?.pushBlockedByStoryId;
  return {
    visible: true,
    unpushedCommitCount: count,
    ...(blockedByStoryId
      ? {
          blockedByStoryId,
          disabledReason: `Push ${blockedByStoryId} first`,
        }
      : {}),
  };
}

export interface StoryPushController {
  visible: boolean;
  isPending: boolean;
  disabledReason: string | undefined;
  error: Error | null;
  push: () => void;
}

/**
 * Per-Story push state and trigger. Pair `StoryPushButton` inside the control
 * row with `StoryPushError` directly below that row.
 */
export function useStoryPush({
  projectId,
  storyId,
  merged,
  worktree,
}: {
  projectId: string;
  storyId: string;
  merged: boolean;
  worktree: StoryPushWorktree | undefined;
}): StoryPushController {
  const { mutate, isPending: mutationPending, variables, error: mutationError } =
    usePushStory(projectId);
  const state = storyPushState({ merged }, worktree);
  // Scope pending and error state to `storyId` when a caller switches targets.
  const forThisStory = variables === storyId;
  const isPending = mutationPending && forThisStory;
  const error = state.visible && forThisStory ? mutationError : null;
  const disabledReason = state.visible ? state.disabledReason : undefined;

  const push = useCallback(() => {
    mutate(storyId);
  }, [mutate, storyId]);

  return {
    visible: state.visible,
    isPending,
    disabledReason,
    error,
    push,
  };
}

/** Map a failed push error into `ShellInlineFault` copy. */
export function pushStoryFaultCopy(error: Error): {
  message: string;
  hint: string;
} {
  const body =
    error instanceof ApiError && error.body && typeof error.body === "object"
      ? (error.body as { reason?: unknown; ancestorStoryId?: unknown })
      : undefined;
  if (body?.reason === "push-diverged") {
    return {
      message: error.message,
      hint: "Pull or rebase on the Story branch, then push again.",
    };
  }
  if (body?.reason === "push-ancestor-unpushed") {
    const ancestor =
      typeof body.ancestorStoryId === "string"
        ? body.ancestorStoryId
        : undefined;
    return {
      message: error.message,
      hint: ancestor
        ? `Push ${ancestor} first, then push this Story again.`
        : "Push the stacked base Story first, then push again.",
    };
  }
  return {
    message: error.message,
    hint: "Resolve the error, then push again.",
  };
}

/**
 * Shared push button. Renders nothing when the Story is merged or has no
 * unpushed commits; shows `Pushing...` while in flight and stays visible on
 * failure so the human can retry.
 */
export function StoryPushButton({
  storyId,
  push,
  label = "Push changes",
  quiet = false,
  variant = "default",
  size = "sm",
  className,
  testId,
  reasonTestId,
  showReasonInline = true,
}: {
  storyId: string;
  push: StoryPushController;
  label?: string;
  /** Matches quiet link-styled row actions (Effort work root Story rows). */
  quiet?: boolean;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  testId?: string;
  reasonTestId?: string;
  /** Render the ancestor-disabled reason beside the button when blocked. */
  showReasonInline?: boolean;
}) {
  if (!push.visible) return null;

  const blockedReason = push.isPending ? undefined : push.disabledReason;
  const resolvedTestId = testId ?? `story-push-${storyId}`;
  const resolvedReasonTestId = reasonTestId ?? `story-push-reason-${storyId}`;
  const inlineReason = showReasonInline ? blockedReason : undefined;
  const reasonId = inlineReason ? resolvedReasonTestId : undefined;

  return (
    <ActionWithDisabledReason
      reason={inlineReason}
      reasonId={reasonId}
      reasonTestId={resolvedReasonTestId}
    >
      <Button
        type="button"
        variant={quiet ? "link" : variant}
        size={quiet ? "sm" : size}
        className={cn(quiet && QUIET_LINK, className)}
        data-testid={resolvedTestId}
        aria-busy={push.isPending || undefined}
        aria-describedby={reasonId}
        title={blockedReason}
        disabled={push.isPending || Boolean(blockedReason)}
        onClick={push.push}
      >
        {push.isPending ? "Pushing..." : label}
      </Button>
    </ActionWithDisabledReason>
  );
}

/** Inline push error banner placed directly below the push control's row. */
export function StoryPushError({
  storyId,
  error,
  className,
  testId,
}: {
  storyId: string;
  error: Error | null;
  className?: string;
  testId?: string;
}) {
  if (!error) return null;
  const fault = pushStoryFaultCopy(error);
  return (
    <div
      data-testid={testId ?? `story-push-error-${storyId}`}
      className={className}
    >
      <ShellInlineFault message={fault.message} hint={fault.hint} />
    </div>
  );
}
