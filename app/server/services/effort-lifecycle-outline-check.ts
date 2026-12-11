import type { LifecycleAction } from "../../src/features/issues/lib/effort-lifecycle.js";
import type { CommitSyncCheck, OutlineCheck } from "../schemas.js";
import type { EffortContents } from "./effort-board.js";
import { waitsOnHuman, type LifecycleSession } from "./effort-lifecycle-sessions.js";

type Story = EffortContents["stories"][number];
type StoryReview = EffortContents["reviews"][number];

export const OUTLINE_CHECK_WAIT_REASON =
  "Answer Yes, Not now, or Amend on the outline draft.";

function effortOutlineChecks(
  effortId: string,
  reviews: readonly StoryReview[],
  stories: readonly Story[],
): Array<OutlineCheck | CommitSyncCheck> {
  const checks: Array<OutlineCheck | CommitSyncCheck> = [];
  for (const review of reviews) {
    for (const submission of review.submissions) {
      if (submission.outlineCheck?.outline === effortId) {
        checks.push(submission.outlineCheck);
      }
    }
  }
  for (const story of stories) {
    if (story.commitSyncCheck?.outline === effortId) {
      checks.push(story.commitSyncCheck);
    }
  }
  return checks;
}

export function waitingOutlineCheckSessions(
  effortId: string,
  reviews: readonly StoryReview[],
  stories: readonly Story[],
  owned: readonly LifecycleSession[],
): LifecycleSession[] {
  const ids = new Set<string>();
  for (const check of effortOutlineChecks(effortId, reviews, stories)) {
    if (check.status === "waiting" && check.conversationId !== undefined) {
      ids.add(check.conversationId);
    }
  }
  return owned.filter((session) => ids.has(session.id) && waitsOnHuman(session));
}

export function failedCommitSyncCheck(
  effortId: string,
  effortArchived: boolean,
  stories: readonly Story[],
): { story: Story; check: CommitSyncCheck } | undefined {
  const story = stories.find(
    (candidate) =>
      (!candidate.archived || effortArchived) &&
      candidate.commitSyncCheck?.outline === effortId &&
      candidate.commitSyncCheck.status === "failed",
  );
  if (!story?.commitSyncCheck) return undefined;
  return { story, check: story.commitSyncCheck };
}

function outlineCheckRecoveryAction(
  effect: "retry-outline-check" | "dismiss-outline-check",
  label: "Retry" | "Dismiss",
  tone: LifecycleAction["tone"],
  storyId: string,
): LifecycleAction {
  return {
    label,
    tone,
    destination: { kind: "immediate", effect, storyId },
  };
}

export function outlineCheckRecoveryActions(storyId: string): LifecycleAction[] {
  return [
    outlineCheckRecoveryAction("retry-outline-check", "Retry", "primary", storyId),
    outlineCheckRecoveryAction("dismiss-outline-check", "Dismiss", "quiet", storyId),
  ];
}
