import type { NestedStep, TranscriptEvent } from "@server/schemas";
import { isSubAgentToolCall } from "./subagent";
import {
  findOpenThinkingIndex,
  isNestedThinkingInterrupt,
  isTopLevelThinkingInterrupt,
} from "./thinking-coalesce";

/** Info-line payload when an event renders as a labeled row in the thread body. */
export type TranscriptInfoLine = {
  label: string;
  text: string;
};

export type OrdinaryToolCallEvent = Extract<
  TranscriptEvent,
  { type: "tool_call" }
>;

export type TranscriptRenderSegment =
  | { kind: "row"; event: TranscriptEvent }
  | { kind: "tool_use_group"; events: OrdinaryToolCallEvent[] };

export type OrdinaryNestedToolCall = Extract<NestedStep, { kind: "tool_call" }>;

export type NestedTranscriptRenderSegment =
  | { kind: "row"; step: NestedStep; index: number }
  | { kind: "tool_use_group"; steps: OrdinaryNestedToolCall[] };

export type ToolUseGroupStatus = OrdinaryToolCallEvent["status"];

/** True when no later thinking, assistant, or tool call has superseded this row. */
export function isLiveThinking(
  events: readonly TranscriptEvent[],
  index: number,
): boolean {
  for (let i = index + 1; i < events.length; i++) {
    const kind = events[i]?.type;
    if (kind === "thinking" || kind === "assistant" || kind === "tool_call") {
      return false;
    }
  }
  return true;
}

/** True when a tool_call row renders as TranscriptToolCall, not SubagentCard. */
export function isOrdinaryToolCall(
  event: TranscriptEvent,
): event is OrdinaryToolCallEvent {
  return event.type === "tool_call" && !isSubAgentToolCall(event);
}

/**
 * Events omitted from the thread body (same set TranscriptEventRow returns
 * null for). They must not split a Tool use group.
 */
function isOmittedTranscriptRow(event: TranscriptEvent): boolean {
  switch (event.type) {
    case "usage":
    case "run_usage":
    case "subagent_update":
    case "absorbed_replay":
      return true;
    case "status":
      return !event.message;
    default:
      return false;
  }
}

/** Aggregate header status for a Tool use group (never empty). */
export function toolUseGroupStatus(
  events: readonly { status: ToolUseGroupStatus }[],
): ToolUseGroupStatus {
  if (events.some((event) => event.status === "error")) return "error";
  if (events.some((event) => event.status === "running")) return "running";
  return "completed";
}

/**
 * Tool whose name / one-line summary appears in the collapsed group header.
 * Latest running child in transcript order while any run; otherwise the last child.
 */
export function toolUseGroupHintEvent<T extends { status: ToolUseGroupStatus }>(
  events: readonly T[],
): T | undefined {
  if (events.length === 0) return undefined;
  let latestRunning: T | undefined;
  for (const event of events) {
    if (event.status === "running") {
      latestRunning = event;
    }
  }
  return latestRunning ?? events[events.length - 1];
}

/**
 * Fold consecutive ordinary tool_call events into Tool use groups. Thinking,
 * assistant text, SubagentCard, and any other visible non-ordinary-tool row
 * break a group. A lone ordinary tool still becomes a one-item group.
 */
export function groupOrdinaryToolCalls(
  events: readonly TranscriptEvent[],
): TranscriptRenderSegment[] {
  const segments: TranscriptRenderSegment[] = [];
  let group: OrdinaryToolCallEvent[] = [];

  const flushGroup = () => {
    if (group.length === 0) return;
    segments.push({ kind: "tool_use_group", events: group });
    group = [];
  };

  for (const event of events) {
    if (isOrdinaryToolCall(event)) {
      group.push(event);
      continue;
    }
    if (isOmittedTranscriptRow(event)) continue;
    flushGroup();
    segments.push({ kind: "row", event });
  }
  flushGroup();
  return segments;
}

/** True when a nested tool_call row renders as TranscriptToolCall, not SubagentCard. */
function isOrdinaryNestedToolCall(
  step: NestedStep,
  nestedRunCallIds: { has(callId: string): boolean },
): step is OrdinaryNestedToolCall {
  return step.kind === "tool_call" && !nestedRunCallIds.has(step.callId);
}

/**
 * Fold consecutive ordinary nested tool_call steps into Tool use groups.
 * Thinking, text, step markers, SubagentCard, and any other visible
 * non-ordinary-tool step break a group. Liveness is omitted without splitting.
 * A lone ordinary nested tool still becomes a one-item group.
 */
export function groupOrdinaryNestedToolCalls(
  steps: readonly NestedStep[],
  nestedRunCallIds: { has(callId: string): boolean },
): NestedTranscriptRenderSegment[] {
  const segments: NestedTranscriptRenderSegment[] = [];
  let group: OrdinaryNestedToolCall[] = [];

  const flushGroup = () => {
    if (group.length === 0) return;
    segments.push({ kind: "tool_use_group", steps: group });
    group = [];
  };

  for (let index = 0; index < steps.length; index++) {
    const step = steps[index]!;
    if (isOrdinaryNestedToolCall(step, nestedRunCallIds)) {
      group.push(step);
      continue;
    }
    if (step.kind === "liveness") continue;
    flushGroup();
    segments.push({ kind: "row", step, index });
  }
  flushGroup();
  return segments;
}

/** True while an ordinary (non-delegation) tool call is still running. */
export function hasRunningOrdinaryToolCall(
  events: readonly TranscriptEvent[],
): boolean {
  return events.some(
    (event) => isOrdinaryToolCall(event) && event.status === "running",
  );
}

/** Nested-step counterpart of {@link hasRunningOrdinaryToolCall}. */
export function hasRunningOrdinaryNestedToolCall(
  steps: readonly NestedStep[],
  nestedRunCallIds: { has(callId: string): boolean },
): boolean {
  return steps.some(
    (step) =>
      isOrdinaryNestedToolCall(step, nestedRunCallIds) &&
      step.status === "running",
  );
}

function joinThinkingText(earlier: string, later: string): string {
  return `${earlier}\n\n${later}`;
}

/**
 * The transcript as shown with tool use hidden: ordinary tool calls are
 * dropped (delegations stay), and thinking that only hidden calls or
 * invisible noise separated merges into one block, so a live block stays
 * open until a visible row follows it.
 */
export function withoutOrdinaryToolCalls(
  events: readonly TranscriptEvent[],
): TranscriptEvent[] {
  const shown: TranscriptEvent[] = [];
  for (const event of events) {
    if (isOrdinaryToolCall(event)) continue;
    if (event.type === "thinking") {
      const openIndex = findOpenThinkingIndex(
        shown,
        (item) => item.type === "thinking",
        isTopLevelThinkingInterrupt,
      );
      const open = shown[openIndex];
      if (open?.type === "thinking") {
        shown[openIndex] = {
          ...open,
          text: joinThinkingText(open.text, event.text),
          at: event.at,
          ...(event.seq !== undefined ? { seq: event.seq } : {}),
        };
        continue;
      }
    }
    shown.push(event);
  }
  return shown;
}

/** Nested-step counterpart of {@link withoutOrdinaryToolCalls}. */
export function withoutOrdinaryNestedToolCalls(
  steps: readonly NestedStep[],
  nestedRunCallIds: { has(callId: string): boolean },
): NestedStep[] {
  const shown: NestedStep[] = [];
  for (const step of steps) {
    if (isOrdinaryNestedToolCall(step, nestedRunCallIds)) continue;
    if (step.kind === "thinking") {
      const openIndex = findOpenThinkingIndex(
        shown,
        (item) => item.kind === "thinking",
        isNestedThinkingInterrupt,
      );
      const open = shown[openIndex];
      if (open?.kind === "thinking") {
        shown[openIndex] = {
          ...open,
          text: joinThinkingText(open.text, step.text),
        };
        continue;
      }
    }
    shown.push(step);
  }
  return shown;
}

/**
 * Same order as `enclosingHumanTurn` in `run-sequence.ts`: stored `seq` first,
 * then `at`. A turn owns every event from its `prompt` up to the next one.
 */
function compareTranscriptOrder(
  a: { seq?: number; at: string },
  b: { seq?: number; at: string },
): number {
  if (a.seq !== undefined && b.seq !== undefined && a.seq !== b.seq) {
    return a.seq - b.seq;
  }
  return a.at.localeCompare(b.at);
}

/** One prompt-delimited turn. No ordinal — SDK run rows own turn numbering. */
export type TranscriptTurn = {
  /** Seq of the last `assistant` event; absent while the turn has none yet. */
  lastAssistantSeq?: number;
  /** Seq of the last event of any type — the fork cut. */
  lastEventSeq: number;
  /** True for the trailing turn, the only one that can be in flight. */
  isLastTurn: boolean;
};

/**
 * Derive one entry per `prompt`. `lastAssistantSeq` is where a fork icon
 * renders; `lastEventSeq` is later whenever trailing `usage`, `request`, or
 * `delegation_recovery` and `host_crash_recovery` events follow the final
 * assistant message.
 */
export function deriveTurns(
  events: readonly TranscriptEvent[],
): TranscriptTurn[] {
  const ordered = events.slice().sort(compareTranscriptOrder);
  const groups: TranscriptEvent[][] = [];

  for (const event of ordered) {
    if (event.type === "prompt") {
      groups.push([event]);
      continue;
    }
    const current = groups[groups.length - 1];
    if (current) current.push(event);
  }

  return groups.map((group, index) => {
    const last = group[group.length - 1];
    if (last?.seq === undefined) {
      throw new Error("deriveTurns: turn is missing a last event seq");
    }
    let lastAssistantSeq: number | undefined;
    for (const event of group) {
      if (event.type === "assistant" && event.seq !== undefined) {
        lastAssistantSeq = event.seq;
      }
    }
    return {
      ...(lastAssistantSeq !== undefined ? { lastAssistantSeq } : {}),
      lastEventSeq: last.seq,
      isLastTurn: index === groups.length - 1,
    };
  });
}

/** Map bookkeeping events to labeled thread rows; null means omit from the body. */
export function transcriptInfoLine(
  event: TranscriptEvent,
): TranscriptInfoLine | null {
  switch (event.type) {
    case "usage":
    case "run_usage":
      return null;
    case "status":
      if (!event.message) return null;
      return { label: "Status", text: event.message };
    case "task": {
      const parts = [event.status, event.text].filter(Boolean);
      return {
        label: "Task",
        text: parts.length > 0 ? parts.join(" · ") : "update",
      };
    }
    case "request":
      return { label: "Request", text: event.requestId };
    case "delegation_recovery":
    case "host_crash_recovery":
      return { label: "Recovery", text: event.message };
    default:
      return null;
  }
}
