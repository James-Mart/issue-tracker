import type { ReactNode } from "react";
import { AlertCircle, AlertTriangle } from "lucide-react";
import { Link } from "react-router-dom";
import type { DerivedState, IssueRecord } from "@server/schemas";
import { RailNode } from "@/components/ui/rail";
import { cn } from "@/lib/utils/cn";
import { AxisChips } from "./axis-chips";
import { isReadyToLandFromIndexes, leafTaskProgressCount } from "../lib/derived";
import type { FlowItem } from "../lib/flow";
import type { TreeRowIndexes } from "../lib/tree-row-indexes";
import {
  flowItemAttentionReason,
  flowItemNeedsAttention,
  flowRowIsLive,
} from "../lib/flow";
import type { QueueRowChrome } from "../lib/queue-reorder";
import { formatTimeInQueue, type QueueStage } from "../lib/queue-view";
import { issueRailNodeState } from "../lib/rail-state";

function flowRowStatusChips(
  item: FlowItem,
  indexes: TreeRowIndexes,
): ReactNode | undefined {
  if (
    item.issue.kind !== "story" ||
    item.issue.prUrl ||
    !isReadyToLandFromIndexes(item.issue, item.state, indexes)
  ) {
    return undefined;
  }
  return <AxisChips chips={[{ variant: "todo", label: "awaiting PR" }]} />;
}

function queueWait(item: FlowItem): string | undefined {
  return item.issue.kind === "root" ? item.issue.workQueuedAt : undefined;
}

export interface FlowRowProps {
  item: FlowItem;
  indexes: TreeRowIndexes;
  issues: IssueRecord[];
  derived: Record<string, DerivedState>;
  avatar?: ReactNode;
  actions?: ReactNode;
  /** Labeled row action rendered at the trailing end of the card. */
  trailingActions?: ReactNode;
  /** Row-attached launch fault; retry is the restored queue control. */
  launchFault?: string;
  /** Inline content rendered directly below the row card (e.g. push error). */
  below?: ReactNode;
  /** When set, the full row drills in here; actions stay outside the link. */
  to?: string;
  drillInState?: unknown;
  /** Project name shown on the row. Recently merged names each row's project. */
  projectTitle?: string;
  /** Queue row treatment. Absent on rows outside the queue. */
  queueStage?: QueueStage;
  /** Waiting-row drag chrome. Absent when the row is not reorderable. */
  queueChrome?: QueueRowChrome;
}

/**
 * Cockpit flow row: state disc on the bucket rail, a reserved icon slot left
 * of the title, chips snug after the title.
 */
export function FlowRow({
  item,
  indexes,
  issues,
  derived,
  avatar,
  actions,
  trailingActions,
  launchFault,
  below,
  to,
  drillInState,
  projectTitle,
  queueStage,
  queueChrome,
}: FlowRowProps) {
  const hasTrailingActions = trailingActions != null;
  const baseRailState = issueRailNodeState(item.issue, item.state, indexes);
  const railState =
    queueStage === "running"
      ? "in-flight"
      : queueStage === "waiting" || queueStage === "parked"
        ? "ready"
        : baseRailState;
  const live = flowRowIsLive(
    item,
    queueStage,
    baseRailState,
    issues,
    derived,
  );
  const count = leafTaskProgressCount(item.issue, indexes);
  const waitingSince = queueStage === "waiting" ? queueWait(item) : undefined;
  const chips = flowRowStatusChips(item, indexes);
  const attention = flowItemNeedsAttention(item);
  const attentionReason = attention ? flowItemAttentionReason(item) : null;
  const blocked = Boolean(item.state?.blocked);
  const meta =
    waitingSince ? (
      <time
        dateTime={waitingSince}
        data-testid="queue-time-in-queue"
        className="font-mono text-xs tabular-nums text-muted-foreground"
      >
        {formatTimeInQueue(waitingSince)}
      </time>
    ) : chips != null || attention || blocked || count != null ? (
      <span className="cockpit-row-meta inline-flex items-center gap-1.5">
        {chips}
        {attention ? (
          <span className="inline-flex min-w-0 items-center gap-1">
            <AlertTriangle
              aria-label="needs attention"
              className="h-3.5 w-3.5 shrink-0 [color:hsl(var(--warning))]"
            />
            {attentionReason ? (
              <span
                data-testid="cockpit-row-attention-reason"
                className="max-w-[12rem] truncate text-[11px] text-muted-foreground"
                title={attentionReason}
              >
                {attentionReason}
              </span>
            ) : null}
          </span>
        ) : null}
        {blocked ? (
          <AlertCircle
            aria-label="blocked"
            className="h-3.5 w-3.5 shrink-0 [color:hsl(var(--blocked))]"
          />
        ) : null}
        {count != null ? (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {count}
          </span>
        ) : null}
      </span>
    ) : null;

  return (
    <RailNode
      state={railState}
      edge={
        queueStage === "waiting"
          ? "solid"
          : item.state?.blocked
            ? "dashed"
            : "solid"
      }
      glow={live}
      className="items-start py-1"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div
          data-queue-row={queueChrome?.rowId}
          data-queue-project={queueChrome?.projectId}
          data-queue-drop={queueChrome?.dropEdge}
          data-queue-stage={queueStage}
          data-queue-dragging={queueChrome?.dragging ? "true" : undefined}
          className={cn(
            "relative flex min-w-0 flex-1 flex-wrap gap-2 rounded-lg border border-border bg-card px-3.5 py-[11px] shell:flex-nowrap shell:items-center",
            hasTrailingActions ? "items-center" : "items-start",
            queueStage === "parked" && "opacity-60",
            queueChrome?.dragging && "opacity-50",
            queueChrome?.dropEdge === "before" &&
              "border-t-[hsl(var(--rail-lit))]",
            queueChrome?.dropEdge === "after" &&
              "border-b-[hsl(var(--rail-lit))]",
          )}
        >
          {to != null ? (
            <Link
              to={to}
              state={drillInState}
              aria-label={
                projectTitle
                  ? `${item.issue.title}, ${projectTitle}`
                  : item.issue.title
              }
              className="absolute inset-0 z-0 rounded-lg"
            />
          ) : null}
          <div
            className={cn(
              "relative z-[1] flex max-w-full flex-1 gap-2 shell:min-w-0",
              hasTrailingActions
                ? "items-center min-w-[min(100%,14rem)]"
                : "items-start min-w-[calc(2.75rem+5ch+0.5rem)]",
              to != null && "pointer-events-none",
            )}
          >
            {avatar != null ? (
              <span className="inline-flex shrink-0">{avatar}</span>
            ) : null}
            <span
              data-testid="cockpit-row-action-slot"
              className={cn(
                "cockpit-row-action-slot",
                to != null && "pointer-events-auto",
              )}
            >
              {actions}
            </span>
            <div className="cockpit-row-pack">
              <div className="cockpit-row-cluster">
                {projectTitle ? (
                  <span
                    data-testid="cockpit-row-project"
                    className="max-w-[11rem] shrink-0 truncate font-mono text-[11px] font-normal text-muted-foreground"
                    title={projectTitle}
                  >
                    {projectTitle}
                  </span>
                ) : null}
                <span
                  className={cn(
                    "cockpit-row-title font-medium",
                    queueStage === "parked"
                      ? "text-muted-foreground"
                      : "text-foreground",
                  )}
                  title={item.issue.title}
                >
                  {item.issue.title}
                </span>
                {meta}
              </div>
              <span className="cockpit-row-spacer" aria-hidden />
            </div>
          </div>
          {hasTrailingActions ? (
            <span
              data-testid="cockpit-row-trailing-actions"
              className={cn(
                "relative z-[1] inline-flex max-w-full shrink-0 flex-wrap items-center gap-2",
                to != null && "pointer-events-auto",
              )}
            >
              {trailingActions}
            </span>
          ) : null}
        </div>
        {launchFault ? (
          <p
            role="alert"
            data-testid="flow-row-launch-fault"
            className="rounded-md border border-[hsl(var(--blocked))]/35 bg-[hsl(var(--blocked))]/10 px-2.5 py-1.5 font-mono text-[11px] leading-snug text-[hsl(var(--blocked))]"
          >
            {launchFault}
          </p>
        ) : null}
        {below}
      </div>
    </RailNode>
  );
}
