import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type {
  LifecycleAction,
  LifecycleStage,
  LifecycleWait,
} from "../lib/effort-lifecycle";
import { formatElapsedCompact } from "../lib/format-relative-updated-at";
import { IssueLink } from "./issue-link";

const ACTION_VARIANTS = {
  primary: "primary",
  warn: "warn",
  quiet: "outline",
} as const satisfies Record<LifecycleAction["tone"], string>;

/** One lifecycle action as a button in its tone. */
export function LifecycleActionButton({
  action,
  pending,
  onAction,
  className,
}: {
  action: LifecycleAction;
  pending?: boolean;
  onAction: (action: LifecycleAction) => void;
  className?: string;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={ACTION_VARIANTS[action.tone]}
      className={className}
      disabled={pending}
      aria-busy={pending || undefined}
      data-testid="lifecycle-action"
      data-action={action.label}
      onClick={() => onAction(action)}
    >
      {action.label}
    </Button>
  );
}

function Strip({
  label,
  testId,
  children,
}: {
  label: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-3 py-2.5"
      data-testid={testId}
    >
      <span className="font-mono text-[11px] text-muted-foreground">{label}</span>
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

/** The button the stage strip carries, so the panel below does not repeat it. */
export function stripActionOf(
  stage: LifecycleStage,
  wait: LifecycleWait | undefined,
): LifecycleAction | undefined {
  if (stage.state === "failed") return stage.actions.find((action) => action.label === "Retry");
  if (stage.state === "waiting") return wait?.action;
  return undefined;
}

/**
 * The one strip that opens a stage panel: "Stage failed" with its reason and
 * Retry, "Waiting on you" with the wait's subject and button, or the running card.
 */
export function StageStrip({
  stage,
  wait,
  ownerId,
  waitActionOpen,
  renderAction,
}: {
  stage: LifecycleStage;
  wait: LifecycleWait | undefined;
  /** The Effort; a flag on it needs no link to itself. */
  ownerId: string;
  /** The page shows what the wait's button opens, so the strip shows the wait's reason in its place. */
  waitActionOpen: boolean;
  renderAction: (action: LifecycleAction) => ReactNode;
}) {
  if (stage.state === "failed") {
    const retry = stripActionOf(stage, wait);
    return (
      <Strip label="Stage failed" testId="stage-failed">
        {stage.reason ? <span className="min-w-0 text-sm text-foreground">{stage.reason}</span> : null}
        {retry ? renderAction(retry) : null}
      </Strip>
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
