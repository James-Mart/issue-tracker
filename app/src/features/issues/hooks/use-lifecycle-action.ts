import { useState } from "react";
import { useSendConversationMessage } from "@/features/agents/api/mutations";
import { useStartDescriber } from "../api/effort-placement";
import { useOutlineCheckRecovery } from "../api/outline-check-actions";
import {
  isOutlineCheckRecoveryAction,
  type LifecycleAction,
  type LifecycleDialog,
} from "../lib/effort-lifecycle";
import { CONTINUE_RUN_PROMPT } from "../lib/effort-stage";

export type LifecycleActionHandlers = {
  onDialog: (dialog: LifecycleDialog) => void;
  onSlideOver: (sessionId: string, focusComposer: boolean) => void;
  onDiscardProposals: (rootId: string) => void;
  onReviewShape: (rootId: string) => void;
};

/** Runs a lifecycle action at its destination; the page decides nothing about which apply. */
export function useLifecycleAction(
  effort: { id: string },
  handlers: LifecycleActionHandlers,
) {
  const send = useSendConversationMessage();
  const describe = useStartDescriber(effort.id);
  const outlineCheck = useOutlineCheckRecovery();
  const [pendingLabel, setPendingLabel] = useState<string | undefined>();
  const settle = { onSettled: () => setPendingLabel(undefined) };

  const run = (action: LifecycleAction) => {
    const { destination } = action;
    if (destination.kind === "dialog") {
      handlers.onDialog(destination.dialog);
    } else if (destination.kind === "slide-over") {
      handlers.onSlideOver(destination.sessionId, destination.focusComposer === true);
    } else if (destination.kind === "shape-gate") {
      handlers.onReviewShape(destination.issueId);
    } else if (destination.kind === "immediate") {
      switch (destination.effect) {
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
        case "retry-outline-check":
        case "dismiss-outline-check":
          setPendingLabel(action.label);
          outlineCheck.mutate(
            {
              storyId: destination.storyId,
              action: destination.effect === "retry-outline-check" ? "retry" : "dismiss",
            },
            settle,
          );
          break;
        default:
          throw new Error(`No handler for the lifecycle action "${action.label}" on this page`);
      }
    } else {
      throw new Error(`No handler for the lifecycle action "${action.label}" on this page`);
    }
  };

  const isDisabled = (action: LifecycleAction) =>
    outlineCheck.isPending && isOutlineCheckRecoveryAction(action);

  return { run, pendingLabel, isDisabled };
}
