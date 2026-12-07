import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSendConversationMessage } from "@/features/agents/api/mutations";
import { useStartDescriber } from "../api/effort-placement";
import { useStartStackedStory } from "../api/mutations";
import type { LifecycleAction, LifecycleDialog } from "../lib/effort-lifecycle";
import { CONTINUE_RUN_PROMPT } from "../lib/effort-stage";
import { type IssueBackLocationState, issueBackNavigateState } from "../lib/issue-back";
import { issuePath } from "../lib/links";

export type LifecycleActionHandlers = {
  onDialog: (dialog: LifecycleDialog) => void;
  onSlideOver: (sessionId: string, focusComposer: boolean) => void;
  onOpenReview: (storyId: string) => void;
  onOpenPullRequest: (storyId: string) => void;
  onMergeStory: (storyId: string) => void;
  onDiscardProposals: (rootId: string) => void;
  onReviewShape: (rootId: string) => void;
};

/** Runs a lifecycle action at its destination; the page decides nothing about which apply. */
export function useLifecycleAction(
  effort: { id: string; partOf: string },
  handlers: LifecycleActionHandlers,
) {
  const send = useSendConversationMessage();
  const describe = useStartDescriber(effort.id);
  const startStory = useStartStackedStory();
  const navigate = useNavigate();
  const location = useLocation();
  const [pendingLabel, setPendingLabel] = useState<string | undefined>();
  const settle = { onSettled: () => setPendingLabel(undefined) };

  const run = (action: LifecycleAction) => {
    const { destination } = action;
    if (destination.kind === "dialog") {
      handlers.onDialog(destination.dialog);
    } else if (destination.kind === "slide-over") {
      handlers.onSlideOver(destination.sessionId, destination.focusComposer === true);
    } else if (destination.kind === "story") {
      const state = issueBackNavigateState(
        location.pathname,
        location.search,
        (location.state as IssueBackLocationState | null)?.issueBackStack,
      );
      navigate(issuePath(effort.partOf, destination.issueId), state ? { state } : undefined);
    } else if (destination.kind === "review") {
      handlers.onOpenReview(destination.issueId);
    } else if (destination.kind === "shape-gate") {
      handlers.onReviewShape(destination.issueId);
    } else if (destination.kind === "immediate") {
      switch (destination.effect) {
        case "open-pull-request":
          handlers.onOpenPullRequest(destination.issueId);
          break;
        case "merge-story":
          handlers.onMergeStory(destination.issueId);
          break;
        case "start-story":
          setPendingLabel(action.label);
          startStory.mutate(destination.issueId, settle);
          break;
        case "discard-proposals":
          handlers.onDiscardProposals(destination.issueId);
          break;
        case "continue-run":
          setPendingLabel(action.label);
          send.mutate(
            { id: destination.sessionId, body: { prompt: CONTINUE_RUN_PROMPT } },
            settle,
          );
          break;
        case "write-outline-from-code":
          setPendingLabel(action.label);
          describe.mutate(undefined, settle);
          break;
        default:
          throw new Error(`No handler for the lifecycle action "${action.label}" on this page`);
      }
    } else {
      throw new Error(`No handler for the lifecycle action "${action.label}" on this page`);
    }
  };

  return { run, pendingLabel };
}
