import { useEffect, useMemo, useState } from "react";
import { FIELD_LABELS } from "@server/fields";
import type { ExecutionGate } from "@server/schemas";
import type { EffortDetail } from "@server/services/efforts";
import { ShellState } from "@/app/shell-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import type { StartedChannelSession } from "../api/channel-sessions";
import {
  useDecomposeOutline,
  useStartEffortPlanningSession,
  useUpdateEffort,
} from "../api/mutations";
import { useIssuesQuery } from "../api/queries";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import { READY_TO_DECOMPOSE_LABEL } from "../lib/derived";
import { OUTLINE_PLANNING_EMPTY_TITLE } from "../lib/outline-planning-launch";
import {
  effortChannelDecompose,
  rootsOfEffort,
} from "../lib/effort-work";
import { outlineVersionLabel } from "../lib/effort-detail";
import { ExecutionGateControl } from "./execution-gate-control";
import { ExecutionGateEffectLine } from "./execution-gate-effect-line";
import { GateToggleButton } from "./gate-toggle-button";
import { NewPlanningSessionDialog } from "./outline-new-planning-session";
import { PlannerModelSelect } from "./planner-model-select";

const EMPTY_CLASS = "border-0 bg-transparent px-4 py-8 shadow-none";

const GATE_SENTENCE =
  "Execution gate is this effort's setting for the new work root unless you override it here.";

const READY_DETAIL = `Launch a decomposer on the latest saved outline version. ${GATE_SENTENCE}`;

const OUT_OF_BAND_DETAIL =
  "Turning this off makes this effort ready to decompose.";

/**
 * New planning session on an Effort. With no outline the button grills the
 * idea. With an outline it opens the revision brief.
 */
export function EffortNewPlanningSessionControl({
  effort,
  onStarted,
  disabled = false,
  className,
}: {
  effort: EffortDetail;
  onStarted: (session: StartedChannelSession) => void;
  /** The other channel already has the one live run. */
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState<string | undefined>();
  const start = useStartEffortPlanningSession(effort.id);
  const version = effort.outline?.version;
  const unavailable = disabled || start.isPending;
  const manual = effort.stakeholder === undefined;

  if (version === undefined) {
    return (
      <div className={cn("flex w-full items-center gap-2", className)}>
        {manual ? (
          <PlannerModelSelect
            value={model}
            disabled={unavailable}
            className="h-9"
            onChange={setModel}
          />
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          data-testid="effort-new-planning-session"
          disabled={unavailable}
          title={
            disabled
              ? "Unavailable while the other channel has a live run."
              : undefined
          }
          onClick={() => {
            start.mutate(manual ? { model } : undefined, { onSuccess: onStarted });
          }}
        >
          New planning session
        </Button>
      </div>
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className={cn("w-full", className)}
        data-testid="effort-new-planning-session"
        disabled={disabled}
        title={
          disabled
            ? "Unavailable while the other channel has a live run."
            : undefined
        }
        onClick={() => setOpen(true)}
      >
        New planning session
      </Button>
      <NewPlanningSessionDialog
        effortId={effort.id}
        bodyVersion={version}
        open={open}
        onOpenChange={setOpen}
        onStarted={onStarted}
      />
    </>
  );
}

/** Planning channel when that channel has no session. */
export function EffortPlanningChannelEmptyState({
  label,
  effort,
  blocked,
  onStarted,
}: {
  label: string;
  effort: EffortDetail;
  blocked: boolean;
  onStarted: (session: StartedChannelSession) => void;
}) {
  const detail = effort.outline
    ? "No planner has been started on this effort. Start one to amend the saved version."
    : "No planner has been started on this effort. Start one to grill its idea.";
  return (
    <div data-testid="effort-planning-empty">
      <ShellState
        className={EMPTY_CLASS}
        eyebrow={label}
        title={OUTLINE_PLANNING_EMPTY_TITLE}
        detail={detail}
      />
      <div className="px-4 pb-4">
        <EffortNewPlanningSessionControl
          effort={effort}
          disabled={blocked}
          onStarted={onStarted}
        />
      </div>
    </div>
  );
}

/** Decomposition channel when that channel has no session. */
export function EffortDecompositionEmptyState({
  label,
  effort,
  blocked = false,
}: {
  label: string;
  effort: EffortDetail;
  /** The other channel has a live run, so Decompose would be refused. */
  blocked?: boolean;
}) {
  const update = useUpdateEffort();
  const decompose = useDecomposeOutline(effort.id);
  const { saving, run } = useIssuePatchAction();
  const issues = useIssuesQuery("include");
  const [outOfBand, setOutOfBand] = useState(effort.outOfBand === true);
  const [executionGate, setExecutionGate] = useState<ExecutionGate>(
    effort.executionGate ?? "auto",
  );

  useEffect(() => {
    setOutOfBand(effort.outOfBand === true);
    setExecutionGate(effort.executionGate ?? "auto");
  }, [effort.id, effort.outOfBand, effort.executionGate]);

  const listed = issues.data;
  const roots = useMemo(() => {
    if (!listed) return undefined;
    return rootsOfEffort(listed.issues, effort.id);
  }, [listed, effort.id]);
  const decomposeStart =
    listed === undefined || roots === undefined
      ? undefined
      : effortChannelDecompose(
          { concludedAt: effort.concludedAt, outOfBand },
          effort.outline?.version,
          roots,
          listed.issues,
          listed.derived,
        );
  const ready = decomposeStart?.ready === true;
  const from = decomposeStart?.from;

  const toggleOutOfBand = () => {
    if (saving) return;
    const next = !outOfBand;
    const previous = outOfBand;
    setOutOfBand(next);
    void run(async () => {
      try {
        await update.mutateAsync({
          id: effort.id,
          patch: { outOfBand: next },
        });
      } catch (err) {
        setOutOfBand(previous);
        throw err;
      }
    });
  };

  const start = () => {
    void run(async () => {
      await update.mutateAsync({
        id: effort.id,
        patch: { executionGate },
      });
      await decompose.mutateAsync(from);
    });
  };

  if (outOfBand) {
    return (
      <div data-testid="effort-decomposition-empty" data-state="out-of-band">
        <ShellState
          className={EMPTY_CLASS}
          eyebrow={label}
          title="Implemented out of band"
          detail={OUT_OF_BAND_DETAIL}
          action={
            <GateToggleButton
              id={`effort-out-of-band-${effort.id}`}
              label={FIELD_LABELS.outOfBand}
              testId="effort-out-of-band"
              enabled={outOfBand}
              onToggle={toggleOutOfBand}
              disabled={saving}
            />
          }
        />
      </div>
    );
  }

  if (!issues.data && issues.isLoading) {
    return (
      <p
        role="status"
        className="px-4 py-8 text-center font-mono text-[11px] text-muted-foreground"
      >
        Loading…
      </p>
    );
  }

  if (!ready) {
    return (
      <div data-testid="effort-decomposition-empty" data-state="none">
        <ShellState
          className={EMPTY_CLASS}
          eyebrow={label}
          title={`No ${label.toLowerCase()} session.`}
          detail={`This channel is for ${label.toLowerCase()} work on this effort.`}
        />
      </div>
    );
  }

  return (
    <div data-testid="effort-decomposition-empty" data-state="ready">
      <ShellState
        className={EMPTY_CLASS}
        eyebrow={label}
        title={READY_TO_DECOMPOSE_LABEL}
        detail={
          from === undefined ? (
            READY_DETAIL
          ) : (
            <>
              Launch a decomposer from{" "}
              <span className="font-mono tabular-nums">
                {outlineVersionLabel(from)}
              </span>{" "}
              through the latest saved outline version. {GATE_SENTENCE}
            </>
          )
        }
        action={
          <div className="flex w-full flex-col items-center gap-3">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                data-testid="effort-decompose"
                disabled={saving || blocked}
                onClick={start}
              >
                Decompose
              </Button>
              <ExecutionGateControl
                id={`effort-execution-gate-${effort.id}`}
                testId="effort-execution-gate"
                value={executionGate}
                onChange={setExecutionGate}
                disabled={saving || blocked}
              />
              <GateToggleButton
                id={`effort-out-of-band-${effort.id}`}
                label={FIELD_LABELS.outOfBand}
                testId="effort-out-of-band"
                enabled={outOfBand}
                onToggle={toggleOutOfBand}
                disabled={saving}
              />
            </div>
            <ExecutionGateEffectLine
              value={executionGate}
              testId="effort-execution-gate-effect"
              className="w-full px-2"
            />
          </div>
        }
      />
    </div>
  );
}
