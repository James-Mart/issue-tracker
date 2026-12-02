import { useState } from "react";
import { useSendConversationMessage } from "@/features/agents/api/mutations";
import { useStartDescriber } from "../api/effort-placement";
import type { LifecycleAction } from "../lib/effort-lifecycle";
import { CONTINUE_RUN_PROMPT } from "../lib/effort-stage";

export type LifecycleActionHandlers = {
  onPlanDialog: () => void;
  onSlideOver: (sessionId: string, focusComposer: boolean) => void;
};

/** Runs a lifecycle action at its destination; the page decides nothing about which apply. */
export function useLifecycleAction(effortId: string, handlers: LifecycleActionHandlers) {
  const send = useSendConversationMessage();
  const describe = useStartDescriber(effortId);
  const [pendingLabel, setPendingLabel] = useState<string | undefined>();
  const settle = { onSettled: () => setPendingLabel(undefined) };

  const run = (action: LifecycleAction) => {
    const { destination } = action;
    if (destination.kind === "dialog" && destination.dialog === "plan") {
      handlers.onPlanDialog();
    } else if (destination.kind === "slide-over") {
      handlers.onSlideOver(destination.sessionId, destination.focusComposer === true);
    } else if (destination.kind === "immediate" && destination.effect === "continue-run") {
      setPendingLabel(action.label);
      send.mutate(
        { id: destination.sessionId, body: { prompt: CONTINUE_RUN_PROMPT } },
        settle,
      );
    } else if (destination.kind === "immediate" && destination.effect === "write-outline-from-code") {
      setPendingLabel(action.label);
      describe.mutate(undefined, settle);
    } else {
      throw new Error(`No handler for the lifecycle action "${action.label}" on this page`);
    }
  };

  return { run, pendingLabel };
}

/** Actions the Work root and Code review bodies run here: Retry and Resume. */
export function continuesRun(action: LifecycleAction): boolean {
  return action.destination.kind === "immediate" && action.destination.effect === "continue-run";
}
