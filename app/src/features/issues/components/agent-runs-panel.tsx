import { useState } from "react";
import {
  formatRunDurationBetween,
  formatRunStartTime,
} from "../lib/run-time-format";
import { Link, useLocation } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ShellInlineFault,
  ShellLoadingState,
  ShellState,
} from "@/app/shell-state";
import { mergeTranscriptDeltas } from "@/features/agents/lib/conversation-events-state";
import {
  useHiddenNestedToolsRunning,
  useShownNestedSteps,
} from "@/features/agents/hooks/use-shown-transcript";
import { applyNestedStep } from "@/features/agents/lib/subagent";
import { groupOrdinaryNestedToolCalls } from "@/features/agents/lib/transcript-rows";
import {
  indexedStreamKey,
  toolCallRowKey,
  toolStatusVariant,
  ToolUseGroup,
  TranscriptMarkdownText,
  TranscriptThinking,
  TranscriptToolCall,
  TranscriptWorkingIndicator,
} from "@/features/agents/components/transcript-ui";
import { effortStageRunPath } from "../lib/links";
import { cn } from "@/lib/utils/cn";
import type { AgentRun, NestedStep, TranscriptEvent } from "@server/schemas";
import type { IssueAgentRunsWorkRoot, StageDiagramTarget } from "../api/agent-runs";
import {
  useIssueAgentRunEventsQuery,
  useIssueAgentRunsQuery,
} from "../api/queries";
import { useResearcherTranscriptLive } from "../hooks/use-researcher-transcript-live";
import { useWorkRootAgentRuns } from "../hooks/use-work-root-agent-runs";
import { researcherTranscriptDisplaySteps } from "../lib/researcher-transcript-steps";
import {
  type IssueBackLocationState,
  issueBackNavigateState,
} from "../lib/issue-back";
import {
  AGENTS_DETAIL_TAB_LABEL,
  writeDiffThreadSearchParam,
} from "../lib/issue-detail-tabs";
import { issueChannelPath, issuePath } from "../lib/links";

/** Role recorded on a question-researcher conversation. */
const QUESTION_RESEARCHER_ROLE = "issue-tracker-review-question";

function isQuestionResearcherRun(run: AgentRun): boolean {
  return run.role === QUESTION_RESEARCHER_ROLE;
}

type SubagentUpdateEvent = Extract<TranscriptEvent, { type: "subagent_update" }>;

function runDuration(run: AgentRun): string | null {
  return formatRunDurationBetween(run.startedAt, run.endedAt);
}

function nestedStepKey(step: NestedStep, index: number): string {
  if (step.kind === "tool_call") return toolCallRowKey(step.callId);
  return indexedStreamKey(index, step.kind);
}

function nestedStepsFromEvents(events: SubagentUpdateEvent[]): NestedStep[] {
  let steps: NestedStep[] = [];
  for (const event of events) {
    if (event.parentDelegationId) continue;
    steps = applyNestedStep(steps, event.step);
  }
  return steps;
}

function isLiveNestedThinking(steps: NestedStep[], index: number): boolean {
  for (let i = index + 1; i < steps.length; i++) {
    const kind = steps[i]?.kind;
    if (kind === "thinking" || kind === "text" || kind === "tool_call") {
      return false;
    }
  }
  return true;
}

function AgentRunStepRow({
  step,
  thinkingOpen,
}: {
  step: NestedStep;
  thinkingOpen?: boolean;
}) {
  switch (step.kind) {
    case "text":
      return (
        <TranscriptMarkdownText text={step.text} data-run-step="text" />
      );
    case "thinking":
      return (
        <TranscriptThinking
          text={step.text}
          open={thinkingOpen}
          density="compact"
          data-run-step="thinking"
        />
      );
    case "tool_call":
      return (
        <TranscriptToolCall
          callId={step.callId}
          name={step.name}
          status={step.status}
          args={step.args}
          result={step.result}
          density="compact"
          data-run-step="tool_call"
        />
      );
    default:
      return null;
  }
}

const EMPTY_LIVE_EVENTS: SubagentUpdateEvent[] = [];
const EMPTY_TRANSCRIPT: TranscriptEvent[] = [];

const NO_NESTED_RUNS: ReadonlySet<string> = new Set();

function AgentRunTranscript({
  isLoading,
  error,
  eventCount,
  steps: allSteps,
  running,
}: {
  isLoading: boolean;
  error: Error | null;
  eventCount: number;
  steps: NestedStep[];
  running: boolean;
}) {
  const steps = useShownNestedSteps(allSteps, NO_NESTED_RUNS);
  const toolsRunning = useHiddenNestedToolsRunning(allSteps, NO_NESTED_RUNS);

  if (isLoading && eventCount === 0) {
    return (
      <div
        className="space-y-2 border-t border-border px-3 py-3"
        data-slot="agent-run-body"
        data-state="loading"
        aria-busy="true"
        aria-label="Loading run transcript"
      >
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }

  if (error && eventCount === 0) {
    return (
      <div
        className="border-t border-border px-3 py-3"
        data-slot="agent-run-body"
        data-state="error"
      >
        <ShellInlineFault
          message={error.message}
          hint="Expand again later or reload the page."
        />
      </div>
    );
  }

  const segments = groupOrdinaryNestedToolCalls(steps, NO_NESTED_RUNS);

  return (
    <div
      className="min-w-0 space-y-2 border-t border-border px-3 py-3"
      data-slot="agent-run-body"
      data-state="ready"
    >
      {segments.map((segment) => {
        if (segment.kind === "tool_use_group") {
          return (
            <ToolUseGroup
              key={`tool_use_group-${segment.steps[0]!.callId}`}
              tools={segment.steps}
              density="compact"
              data-run-step="tool_call"
            />
          );
        }
        const { step, index } = segment;
        return (
          <div key={nestedStepKey(step, index)}>
            <AgentRunStepRow
              step={step}
              thinkingOpen={
                running &&
                step.kind === "thinking" &&
                isLiveNestedThinking(steps, index)
              }
            />
          </div>
        );
      })}
      {running && toolsRunning !== null ? (
        <TranscriptWorkingIndicator
          active={toolsRunning}
          data-run-step="working"
        />
      ) : null}
    </div>
  );
}

function NestedAgentRunBody({
  issueId,
  delegationId,
  running,
  liveEvents,
}: {
  issueId: string;
  delegationId: string;
  running: boolean;
  liveEvents: SubagentUpdateEvent[];
}) {
  const { data, isLoading, error } = useIssueAgentRunEventsQuery(
    issueId,
    delegationId,
    true,
  );
  const events = mergeTranscriptDeltas(data?.events ?? [], liveEvents).filter(
    (event): event is SubagentUpdateEvent => event.type === "subagent_update",
  );
  return (
    <AgentRunTranscript
      isLoading={isLoading}
      error={error}
      eventCount={events.length}
      steps={nestedStepsFromEvents(events)}
      running={running}
    />
  );
}

function ResearcherAgentRunBody({
  issueId,
  delegationId,
  conversationId,
  running,
}: {
  issueId: string;
  delegationId: string;
  conversationId: string;
  running: boolean;
}) {
  const { data, isLoading, error } = useIssueAgentRunEventsQuery(
    issueId,
    delegationId,
    true,
  );
  const liveTranscript = useResearcherTranscriptLive(
    issueId,
    delegationId,
    conversationId,
    data !== undefined,
    data?.events,
  );
  const events = mergeTranscriptDeltas(
    data?.events ?? EMPTY_TRANSCRIPT,
    liveTranscript,
  );
  return (
    <AgentRunTranscript
      isLoading={isLoading}
      error={error}
      eventCount={events.length}
      steps={researcherTranscriptDisplaySteps(events)}
      running={running}
    />
  );
}

function AgentRunsCoordinatorLink({
  projectId,
  workRoot,
}: {
  projectId: string;
  workRoot: IssueAgentRunsWorkRoot;
}) {
  const location = useLocation();
  const linkState = issueBackNavigateState(
    location.pathname,
    location.search,
    (location.state as IssueBackLocationState | null)?.issueBackStack,
  );

  return (
    <p className="text-sm text-muted-foreground">
      <Link
        to={issueChannelPath(projectId, workRoot.issueId, "implementing")}
        state={linkState}
        className="font-medium text-foreground underline underline-offset-2 hover:text-[hsl(var(--current))]"
        data-testid="agent-runs-coordinator-link"
      >
        Open coordinator conversation
      </Link>
    </p>
  );
}

export function AgentRunCard({
  run,
  issueId,
  projectId,
  diagram,
  liveEvents = EMPTY_LIVE_EVENTS,
}: {
  run: AgentRun;
  issueId: string;
  projectId: string;
  /** Set when this run's conversation has a row on the owning Effort stage. */
  diagram?: StageDiagramTarget;
  liveEvents?: SubagentUpdateEvent[];
}) {
  const running = run.status === "running";
  const [expanded, setExpanded] = useState(running);
  const duration = runDuration(run);

  return (
    <div
      className="min-w-0 overflow-hidden rounded-lg border border-border bg-card"
      data-run-id={run.delegationId}
      data-conversation-id={run.conversationId}
      data-status={run.status}
      {...(expanded ? { "data-expanded": "" } : {})}
    >
      <div className="flex min-w-0 items-stretch border-l-2 border-l-[hsl(var(--current))]">
        <button
          type="button"
          className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-1.5 gap-y-1 px-3 py-2.5 text-left font-mono text-[11px] text-muted-foreground"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
          data-testid="agent-run-card-header"
        >
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 shrink-0 transition-transform",
              expanded && "rotate-90",
            )}
            aria-hidden
          />
          <Badge
            variant={toolStatusVariant(run.status)}
            className={cn("shrink-0 text-[10px]", running && "animate-pulse")}
            data-status-indicator={run.status}
          >
            {run.status}
          </Badge>
          <span className="shrink-0 text-xs font-medium text-foreground">
            {run.role}
          </span>
          <span className="min-w-0 truncate text-[11px]">{run.model}</span>
          <span
            className="shrink-0 tabular-nums text-[hsl(var(--mut))]"
            data-started-at={run.startedAt}
          >
            {formatRunStartTime(run.startedAt)}
          </span>
          {duration ? (
            <span
              className="shrink-0 tabular-nums text-[hsl(var(--mut))]"
              data-duration={duration}
            >
              {duration}
            </span>
          ) : null}
          {run.isResume ? (
            <span
              className="shrink-0 text-[10px] uppercase tracking-[0.1em] text-[hsl(var(--current))]"
              data-resume-marker=""
            >
              Resume
            </span>
          ) : null}
        </button>
        {run.threadId ? (
          <Link
            to={`${issuePath(projectId, issueId)}?${writeDiffThreadSearchParam(new URLSearchParams(), run.threadId)}`}
            className="flex min-h-11 shrink-0 items-center px-3 text-[11px] font-medium text-[hsl(var(--current))] no-underline hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="agent-run-thread-link"
            aria-label="Answered thread"
          >
            Thread
          </Link>
        ) : null}
        {diagram ? (
          <Link
            to={effortStageRunPath(
              projectId,
              diagram.effortId,
              diagram.stage,
              run.conversationId,
            )}
            className="flex min-h-11 shrink-0 items-center px-3 text-[11px] font-medium text-[hsl(var(--current))] no-underline hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="agent-run-diagram-link"
          >
            Diagram
          </Link>
        ) : null}
      </div>
      {expanded ? (
        isQuestionResearcherRun(run) ? (
          <ResearcherAgentRunBody
            issueId={issueId}
            delegationId={run.delegationId}
            conversationId={run.conversationId}
            running={running}
          />
        ) : (
          <NestedAgentRunBody
            issueId={issueId}
            delegationId={run.delegationId}
            running={running}
            liveEvents={liveEvents}
          />
        )
      ) : null}
    </div>
  );
}

const EMPTY_RUNS: AgentRun[] = [];

export function AgentRunsPanel({
  issueId,
  projectId,
}: {
  issueId: string;
  projectId: string;
}) {
  const { data, isLoading, error } = useIssueAgentRunsQuery(issueId);
  const { runs, liveEventsByParentCallId } = useWorkRootAgentRuns(
    issueId,
    data?.workRoot?.conversationId,
    data?.runs ?? EMPTY_RUNS,
  );

  if (isLoading) {
    return <ShellLoadingState label="Loading agent runs…" />;
  }

  if (error) {
    return (
      <ShellInlineFault
        message={error.message}
        hint="Reload the page or try again in a moment."
      />
    );
  }

  const workRoot = data?.workRoot;
  const coordinatorLink =
    workRoot != null ? (
      <AgentRunsCoordinatorLink projectId={projectId} workRoot={workRoot} />
    ) : null;

  if (runs.length === 0) {
    return (
      <div data-slot="agent-runs-panel" data-testid="agent-runs-empty-state">
        <ShellState
          className="border-0 bg-transparent px-4 py-8 shadow-none"
          eyebrow={AGENTS_DETAIL_TAB_LABEL}
          title="No agent has run against this issue yet."
          detail={coordinatorLink}
        />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-slot="agent-runs-panel">
      {coordinatorLink}
      {runs.map((run) => (
        <AgentRunCard
          key={run.delegationId}
          run={run}
          issueId={issueId}
          projectId={projectId}
          diagram={data?.stageDiagrams?.[run.conversationId]}
          liveEvents={
            liveEventsByParentCallId[run.parentCallId] ?? EMPTY_LIVE_EVENTS
          }
        />
      ))}
    </div>
  );
}
