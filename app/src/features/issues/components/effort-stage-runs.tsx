import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ShellInlineFault, ShellLoadingState } from "@/app/shell-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { usePipelineRunQuery } from "@/features/pipeline/api/queries";
import { RunSequenceDiagram } from "@/features/pipeline/components/run-sequence-diagram";
import { useLiveRunSequence } from "@/features/pipeline/hooks/use-live-run-sequence";
import {
  formatSequenceDuration,
  formatSequenceTokenTotal,
  sequenceRunDurationMs,
  type RunSequence,
} from "@/features/pipeline/run-sequence";
import { useIsMobile } from "@/hooks/use-mobile";
import { useStageRunsQuery } from "../api/queries";
import type { LifecycleStage } from "../lib/effort-lifecycle";
import { formatRunStartTime } from "../lib/run-time-format";
import {
  isListedStageRun,
  type StageRunRow,
  type StageRunStage,
  type StageRunStatus,
} from "../lib/stage-runs";

function statusBadge(status: StageRunStatus) {
  if (status === "live") return <Badge variant="current">live</Badge>;
  if (status === "failed") return <Badge variant="destructive">failed</Badge>;
  return <Badge variant="done">done</Badge>;
}

function runMetrics(sequence: RunSequence | undefined): string | undefined {
  if (!sequence) return undefined;
  const duration = formatSequenceDuration(sequenceRunDurationMs(sequence));
  const tokens = formatSequenceTokenTotal(sequence.tokenTotal);
  const parts = [duration, tokens].filter((part) => part !== undefined);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function useStageRunSequence(conversationId: string) {
  const query = usePipelineRunQuery(conversationId);
  const sequence = useLiveRunSequence(conversationId, query.data);
  return { ...query, sequence, metrics: runMetrics(sequence) };
}

function StageRunSequenceBody({
  sequence,
  metrics,
  isLoading,
  error,
  refetch,
  isFetching,
  layout,
  showMetrics,
}: {
  sequence: RunSequence | undefined;
  metrics: string | undefined;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
  isFetching: boolean;
  layout: "desktop" | "phone";
  showMetrics: boolean;
}) {
  if (isLoading) return <ShellLoadingState label="Loading sequence…" />;
  if (error) {
    return (
      <div>
        <ShellInlineFault message={error.message} hint="Check the server, then reload." />
        <Button
          variant="primary"
          size="sm"
          className="mt-3"
          disabled={isFetching}
          onClick={() => {
            void refetch();
          }}
        >
          Reload
        </Button>
      </div>
    );
  }
  if (!sequence) return null;
  return (
    <div className="flex flex-col gap-2">
      {showMetrics && metrics ? (
        <p className="font-mono text-[10px] text-muted-foreground" data-testid="effort-stage-run-metrics">
          {metrics}
        </p>
      ) : null}
      <RunSequenceDiagram
        sequence={sequence}
        layout={layout}
        fit={layout === "desktop" ? "content" : "pane"}
      />
    </div>
  );
}

function StageRunSequence({
  conversationId,
  layout,
}: {
  conversationId: string;
  layout: "desktop" | "phone";
}) {
  const state = useStageRunSequence(conversationId);
  return (
    <StageRunSequenceBody
      sequence={state.sequence}
      metrics={state.metrics}
      isLoading={state.isLoading}
      error={state.error}
      refetch={() => {
        void state.refetch();
      }}
      isFetching={state.isFetching}
      layout={layout}
      showMetrics={layout === "desktop"}
    />
  );
}

function StageRunPhoneSheet({
  row,
  onClose,
}: {
  row: StageRunRow;
  onClose: () => void;
}) {
  const state = useStageRunSequence(row.conversationId);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="top"
        dismissAffordance="bottom-handle"
        data-testid="effort-stage-run-sheet"
        className="max-h-[85vh] overflow-hidden"
        aria-label={row.label}
      >
        <div className="-mx-6 -mt-6 flex min-h-0 flex-1 flex-col overflow-hidden">
          <SheetTitle className="sr-only">{row.label}</SheetTitle>
          <SheetHeader className="shrink-0 space-y-0 border-b border-border bg-[hsl(var(--panel))] px-6 py-2.5 text-left">
            <p className="font-display text-sm font-semibold text-foreground">{row.label}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground">
              {statusBadge(row.status)}
              {state.metrics ? (
                <span data-testid="effort-stage-run-metrics">{state.metrics}</span>
              ) : null}
            </div>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            <StageRunSequenceBody
              sequence={state.sequence}
              metrics={state.metrics}
              isLoading={state.isLoading}
              error={state.error}
              refetch={() => {
                void state.refetch();
              }}
              isFetching={state.isFetching}
              layout="phone"
              showMetrics={false}
            />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function runStageOf(stage: LifecycleStage): StageRunStage | undefined {
  return stage.stage === "outline" || stage.stage === "workRoot" ? stage.stage : undefined;
}

function EffortStageRunsBody({
  query,
  runId,
  onRunId,
  isMobile,
}: {
  query: ReturnType<typeof useStageRunsQuery>;
  runId: string | undefined;
  onRunId: (conversationId: string | undefined) => void;
  isMobile: boolean;
}) {
  if (query.isLoading) return <ShellLoadingState label="Loading runs…" />;
  if (query.error) {
    return (
      <ShellInlineFault message={query.error.message} hint="Check the server, then reload." />
    );
  }
  const rows = query.data?.runs ?? [];
  const expanded = rows.find((row) => row.conversationId === runId);
  return (
    <>
      <ul className="mt-2 space-y-1">
        {rows.map((row) => {
          const isExpanded = row.conversationId === runId;
          return (
            <li
              key={row.conversationId}
              className="flex w-full flex-col rounded-md border border-border bg-card/30"
              data-testid="effort-stage-run"
              data-conversation-id={row.conversationId}
              data-status={row.status}
            >
              <button
                type="button"
                className="flex w-full flex-wrap items-center gap-2 px-2 py-2 text-left text-sm"
                aria-expanded={isExpanded}
                onClick={() => onRunId(isExpanded ? undefined : row.conversationId)}
              >
                {isMobile ? null : isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="font-medium text-foreground">{row.label}</span>
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                  {formatRunStartTime(row.startedAt)}
                </span>
                {statusBadge(row.status)}
              </button>
              {isExpanded && expanded && !isMobile ? (
                <div className="w-full border-t border-border p-2">
                  <StageRunSequence conversationId={row.conversationId} layout="desktop" />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {expanded && isMobile ? (
        <StageRunPhoneSheet row={expanded} onClose={() => onRunId(undefined)} />
      ) : null}
    </>
  );
}

/**
 * Collapsed Runs list for Outline or Work root. Rows load when the section
 * opens; the sequence loads when a row expands.
 */
export function EffortStageRuns({
  effortId,
  stage,
  rootMerged,
  runId,
  onRunId,
}: {
  effortId: string;
  stage: LifecycleStage;
  rootMerged: boolean;
  /** Conversation expanded from `?run=`, when set. */
  runId: string | undefined;
  onRunId: (conversationId: string | undefined) => void;
}) {
  const runStage = runStageOf(stage);
  const visible =
    runStage !== undefined &&
    stage.sessions.some((session) => isListedStageRun(runStage, session.role, rootMerged));
  if (!visible || runStage === undefined) return null;
  return (
    <EffortStageRunsSection
      effortId={effortId}
      stage={runStage}
      runId={runId}
      onRunId={onRunId}
    />
  );
}

function EffortStageRunsSection({
  effortId,
  stage,
  runId,
  onRunId,
}: {
  effortId: string;
  stage: StageRunStage;
  runId: string | undefined;
  onRunId: (conversationId: string | undefined) => void;
}) {
  const [open, setOpen] = useState(() => runId !== undefined);
  const query = useStageRunsQuery(effortId, stage, open);
  const isMobile = useIsMobile();

  useEffect(() => {
    if (runId) setOpen(true);
  }, [runId]);

  useEffect(() => {
    if (!query.data || !runId) return;
    // A run id from another stage, or one this stage does not list, is not a row.
    if (!query.data.runs.some((row) => row.conversationId === runId)) onRunId(undefined);
  }, [query.data, runId, onRunId]);

  return (
    <div className="border-t border-border pt-3" data-testid="effort-stage-runs">
      <button
        type="button"
        className="flex w-full items-center gap-2 text-left font-mono text-[11px] text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        data-testid="effort-stage-runs-toggle"
        onClick={() => {
          if (open) {
            setOpen(false);
            onRunId(undefined);
          } else {
            setOpen(true);
          }
        }}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
        Runs
      </button>
      {open ? (
        <EffortStageRunsBody
          query={query}
          runId={runId}
          onRunId={onRunId}
          isMobile={isMobile}
        />
      ) : null}
    </div>
  );
}
