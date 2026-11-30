import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { StartedChannelSession } from "../api/channel-sessions";
import { useStartEffortPlanningSession } from "../api/mutations";
import { PlannerModelSelect } from "./planner-model-select";

/**
 * Brief dialog for a follow-up planner session on an Effort. Without
 * `bodyVersion` the dialog shows `unavailable` instead of the brief.
 */
export function NewPlanningSessionDialog({
  effortId,
  bodyVersion,
  unavailable,
  open,
  onOpenChange,
  onStarted,
}: {
  effortId: string;
  bodyVersion?: number;
  /** Shown in place of the brief until the outline version is known. */
  unavailable?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStarted: (session: StartedChannelSession) => void;
}) {
  const [brief, setBrief] = useState("");
  const [model, setModel] = useState<string | undefined>();
  const start = useStartEffortPlanningSession(effortId);
  const trimmed = brief.trim();
  const ready = bodyVersion !== undefined;

  useEffect(() => {
    if (!open) return;
    setBrief("");
    setModel(undefined);
  }, [open]);

  const submit = () => {
    if (!ready) return;
    start.mutate(
      { brief: trimmed, model },
      {
        onSuccess: (session) => {
          onOpenChange(false);
          onStarted(session);
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (start.isPending && !next) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        data-testid="outline-new-planning-session-dialog"
        className="flex max-h-[min(calc(100dvh-2rem),40rem)] flex-col overflow-hidden"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>New planning session</DialogTitle>
          <DialogDescription>
            {ready
              ? `Archives the current planner conversation (it stays in the session picker as read-only). The revision brief is seeded from outline v${bodyVersion}.`
              : unavailable}
          </DialogDescription>
        </DialogHeader>
        {ready ? (
          <div
            data-testid="outline-new-planning-session-body"
            className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-y-contain"
          >
            <label
              htmlFor={`outline-new-planning-brief-${effortId}`}
              className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground"
            >
              Revision brief
            </label>
            <Textarea
              id={`outline-new-planning-brief-${effortId}`}
              data-testid="outline-new-planning-brief"
              value={brief}
              disabled={start.isPending}
              onChange={(event) => setBrief(event.target.value)}
            />
            <label
              htmlFor={`outline-new-planning-model-${effortId}`}
              className="mt-2 font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground"
            >
              Planner model
            </label>
            <PlannerModelSelect
              id={`outline-new-planning-model-${effortId}`}
              value={model}
              disabled={start.isPending}
              className="w-fit"
              onChange={setModel}
            />
          </div>
        ) : null}
        <DialogFooter className="shrink-0">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={start.isPending}
          >
            Cancel
          </Button>
          {ready ? (
            <Button
              type="button"
              variant="current"
              data-testid="outline-new-planning-session-start"
              disabled={!trimmed || start.isPending}
              onClick={submit}
            >
              Start session
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
