import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import {
  isDismissOutlineCheckAction,
  isOutlineCheckRecoveryAction,
  type LifecycleAction,
  type LifecycleStage,
  type LifecycleWait,
} from "../lib/effort-lifecycle";
import { formatElapsedCompact } from "../lib/format-relative-updated-at";
import { IssueLink } from "./issue-link";
import {
  OutlineCheckGuardedAction,
  useOutlineCheckGuard,
} from "./outline-check-blocked-reason";

const ACTION_VARIANTS = {
  primary: "primary",
  warn: "warn",
  quiet: "outline",
} as const satisfies Record<LifecycleAction["tone"], string>;

const FAILED_CHECK_DISMISS_COPY =
  "Dismiss keeps the current outline, discards any pending draft that check owns, and lets coordination continue.";

/** One lifecycle action as a button in its tone. */
export function LifecycleActionButton({
  action,
  pending,
  disabled,
  onAction,
  className,
}: {
  action: LifecycleAction;
  pending?: boolean;
  disabled?: boolean;
  onAction: (action: LifecycleAction) => void;
  className?: string;
}) {
  const guard = useOutlineCheckGuard(action.disabled, { pending, disabled });
  return (
    <OutlineCheckGuardedAction
      block={action.disabled}
      reasonId={guard.reasonId}
      reasonTestId="lifecycle-action-disabled-reason"
      align="center"
    >
      <Button
        type="button"
        size="sm"
        variant={ACTION_VARIANTS[action.tone]}
        className={className}
        disabled={guard.disabled}
        title={guard.title}
        aria-describedby={guard.ariaDescribedBy}
        aria-busy={guard.ariaBusy}
        data-testid="lifecycle-action"
        data-action={action.label}
        onClick={() => onAction(action)}
      >
        {action.label}
      </Button>
    </OutlineCheckGuardedAction>
  );
}

function Strip({
  label,
  testId,
  role,
  className,
  children,
}: {
  label: string;
  testId: string;
  role?: "status";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={role}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2.5",
        className,
      )}
      data-testid={testId}
    >
      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** Live run card: role, status, compact elapsed time, and current activity line. */
export function StageRunningCard({
  running,
  statusLabel = "running",
  now: externalNow,
  testId = "stage-running",
}: {
  running: NonNullable<LifecycleStage["running"]>;
  statusLabel?: string;
  /** Caller-owned clock tick (ms) when multiple elements share one timer. */
  now?: number;
  testId?: string;
}) {
  const [internalNow, setInternalNow] = useState(() => Date.now());
  useEffect(() => {
    if (externalNow !== undefined) return;
    const timer = setInterval(() => setInternalNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [externalNow]);
  const elapsed = formatElapsedCompact(running.startedAt, externalNow ?? internalNow);
  return (
    <div
      className="flex flex-col gap-1 rounded-lg border border-border bg-card px-3 py-2.5"
      data-testid={testId}
    >
      <span className="font-mono text-[11px] tabular-nums [color:hsl(var(--current))]">
        {running.role} · {statusLabel}
        {elapsed ? ` · ${elapsed}` : ""}
      </span>
      <span className="min-w-0 truncate text-sm text-foreground">{running.activity}</span>
    </div>
  );
}

/** A flag's reason, or the issue a wait without a button on this page is about. */
function WaitSubject({ wait, ownerId }: { wait: LifecycleWait; ownerId: string }) {
  const reason = wait.reason ?? (wait.kind === "flag" ? "Needs attention" : undefined);
  return (
    <span className="min-w-0 text-sm text-foreground" data-testid="stage-wait-subject">
      {reason}
      {wait.issueId !== ownerId ? (
        <>
          {reason ? " " : null}
          <IssueLink id={wait.issueId} className="font-mono text-xs text-primary hover:underline">
            {wait.issueId}
          </IssueLink>
        </>
      ) : null}
    </span>
  );
}

function isSessionRetryAction(action: LifecycleAction): boolean {
  return (
    action.destination.kind === "immediate" &&
    action.destination.effect === "continue-run" &&
    action.label === "Retry"
  );
}

/** The buttons the stage strip carries, so the panel below does not repeat them. */
export function stripActionsOf(
  stage: LifecycleStage,
  wait: LifecycleWait | undefined,
): LifecycleAction[] {
  if (stage.state === "failed") {
    return stage.actions.filter(
      stage.failedOutlineCheck ? isOutlineCheckRecoveryAction : isSessionRetryAction,
    );
  }
  if (stage.state === "waiting") return wait?.action ? [wait.action] : [];
  return [];
}

function FailedStageStrip({
  stage,
  actions,
  renderAction,
}: {
  stage: LifecycleStage;
  actions: readonly LifecycleAction[];
  renderAction: (action: LifecycleAction) => ReactNode;
}) {
  const failedCheck = stage.failedOutlineCheck;
  const hasDismiss = actions.some(isDismissOutlineCheckAction);
  return (
    <Strip
      label="Stage failed"
      testId="stage-failed"
      role="status"
      className={
        failedCheck
          ? "flex-col items-start gap-2.5 shell:flex-row shell:items-center shell:gap-x-3"
          : undefined
      }
    >
      {failedCheck ? (
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-xs text-muted-foreground" data-testid="stage-failed-story">
            Outline check for{" "}
            <IssueLink
              id={failedCheck.storyId}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {failedCheck.storyTitle}
            </IssueLink>
          </p>
          {stage.reason ? (
            <p className="text-sm text-foreground" data-testid="stage-failed-reason">
              {stage.reason}
            </p>
          ) : null}
          {hasDismiss ? (
            <p className="text-xs text-muted-foreground">{FAILED_CHECK_DISMISS_COPY}</p>
          ) : null}
        </div>
      ) : stage.reason ? (
        <span className="min-w-0 text-sm text-foreground">{stage.reason}</span>
      ) : null}
      {actions.length > 0 ? (
        failedCheck ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions.map(renderAction)}
          </div>
        ) : (
          actions.map(renderAction)
        )
      ) : null}
    </Strip>
  );
}

/**
 * The one strip that opens a stage panel: "Stage failed" with its reason and
 * recovery actions, "Waiting on you" with the wait's subject and button, or
 * the running card.
 */
export function StageStrip({
  stage,
  wait,
  stripActions,
  ownerId,
  waitActionOpen,
  renderAction,
}: {
  stage: LifecycleStage;
  wait: LifecycleWait | undefined;
  /** Actions already resolved by `stripActionsOf(stage, wait)`. */
  stripActions: readonly LifecycleAction[];
  /** The Effort; a flag on it needs no link to itself. */
  ownerId: string;
  /** The page shows what the wait's button opens, so the strip shows the wait's reason in its place. */
  waitActionOpen: boolean;
  renderAction: (action: LifecycleAction) => ReactNode;
}) {
  if (stage.state === "failed") {
    return (
      <FailedStageStrip
        stage={stage}
        actions={stripActions}
        renderAction={renderAction}
      />
    );
  }
  if (stage.state === "waiting" && wait) {
    if (!waitActionOpen && !wait.action) {
      return (
        <Strip label="Waiting on you" testId="stage-waiting">
          <WaitSubject wait={wait} ownerId={ownerId} />
        </Strip>
      );
    }
    const showReason = wait.reason !== undefined && (waitActionOpen || wait.kind === "answer");
    return (
      <Strip label="Waiting on you" testId="stage-waiting">
        {showReason ? (
          <span className="min-w-0 text-sm text-foreground" data-testid="stage-wait-subject">
            {wait.reason}
          </span>
        ) : null}
        {!waitActionOpen && wait.action ? renderAction(wait.action) : null}
      </Strip>
    );
  }
  if (stage.state === "running" && stage.running) {
    return <StageRunningCard running={stage.running} />;
  }
  return null;
}
