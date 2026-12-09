import { existsSync, mkdirSync } from "fs";
import { randomUUID } from "crypto";
import { join } from "path";
import type {
  SDKCustomTool,
  SDKCustomToolResult,
  SDKJsonValue,
} from "@cursor/sdk";
import { z } from "zod";
import { agentFailureClassSchema } from "../schemas/conversation.js";
import type { AgentRunResult, AgentSdk, AgentStreamEvent } from "./agent-sdk.js";
import { assistantMessageText } from "./assistant-message-text.js";
import {
  classifyAgentFailure,
  isContentEvent,
  isRetryableAgentFailure,
  type AgentFailureClass,
} from "./agent-failure.js";
import { publishFrame } from "./conversation-stream.js";
import {
  appendDelegation,
  appendDelegationEnd,
  appendEvent,
  conversationExists,
  readConversationMeta,
  readDelegations,
} from "./conversations.js";
import { isEffortDirectory, readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import {
  assertGuestAllowsAgentLaunch,
  GUEST_REFUSED_DELEGATE,
} from "./guest-agent-launch.js";
import { readIssueOrThrow } from "./issues.js";
import { EventPipeline } from "./event-pipeline.js";
import {
  MOCKUP_AUTHOR_ROLE,
  recordMockupAuthorPrompt,
  recordMockupAuthorRunEnd,
} from "./mockup-author-session.js";
import { resolveDelegateModel } from "./delegate-model.js";
import { formatModelSelection } from "./model-pins.js";
import {
  agentCapabilities,
  assertDelegableRole,
  resolveRoleRuntime,
  withInject,
  type CustomToolName,
} from "./role-runtime.js";
import { createAgentReadTools } from "./agent-read-tools.js";
import { createReviewFindingTools } from "./code-review-finding.js";
import { createAgentStackTools } from "./agent-stack-tools.js";
import { coalesceCustomTools } from "./custom-tool-coalesce.js";
import { createSdkBugReportTools } from "./sdk-bug-report.js";
import {
  claimDelegationWorktree,
  resetWorktreeLeasesForTests,
} from "./worktree-lease.js";

/** Interval for live-only nested-run liveness frames. */
export const NESTED_RUN_HEARTBEAT_MS = 5000;

/**
 * Cancel a nested run that never emits a content event. Roughly 1.8× the
 * observed healthy maximum time-to-first-content (~166s), and below the
 * upstream give-up at ~410s.
 */
export const NESTED_RUN_FIRST_CONTENT_TIMEOUT_MS = 300_000;

/** Maximum nested delegation depth (conversation root is 0). */
export const MAX_DELEGATION_DEPTH = 3;

const delegateSuccessSchema = z.object({
  ok: z.literal(true),
  agentId: z.string(),
  reply: z.string(),
});

const delegateRunFailureSchema = z.object({
  ok: z.literal(false),
  failureClass: agentFailureClassSchema,
  isRetryable: z.boolean(),
  message: z.string(),
  agentId: z.string(),
});

const delegateModelUnavailableSchema = z.object({
  ok: z.literal(false),
  failureClass: z.literal("model-unavailable"),
  isRetryable: z.literal(false),
  message: z.string(),
});

export const delegateResultSchema = z.union([
  delegateSuccessSchema,
  delegateRunFailureSchema,
  delegateModelUnavailableSchema,
]);

export type DelegateResult = z.infer<typeof delegateResultSchema>;
type DelegateRunFailure = z.infer<typeof delegateRunFailureSchema>;

const delegationEndSchema = z.object({
  status: z.enum(["completed", "error"]),
  endedAt: z.string(),
  failureClass: agentFailureClassSchema.optional(),
});

const delegationRowSchema = z.object({
  delegationId: z.string(),
  agentId: z.string(),
  role: z.string(),
  model: z.string(),
  at: z.string(),
  parentDelegationId: z.string().optional(),
  end: delegationEndSchema.optional(),
});

const delegationsListingSchema = z.union([
  z.object({
    root: z.object({ agentId: z.string() }),
    delegations: z.array(delegationRowSchema),
  }),
  z.object({
    delegations: z.tuple([]),
  }),
]);

export type DelegationsListing = z.infer<typeof delegationsListingSchema>;

function toolOutputSchema<T extends z.ZodType>(
  schema: T,
): Record<string, SDKJsonValue> {
  return z.toJSONSchema(schema) as Record<string, SDKJsonValue>;
}

const DELEGATE_TOOL_ANNOTATIONS = {
  title: "Delegate to role",
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const DELEGATIONS_TOOL_ANNOTATIONS = {
  title: "List delegations",
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

async function persistSettledRunUsage(
  conversationId: string | undefined,
  waited: AgentRunResult,
  agentId: string,
  parentCallId: string | undefined,
): Promise<void> {
  if (!waited.usage || !conversationId || !conversationExists(conversationId)) {
    return;
  }
  const event = {
    type: "run_usage" as const,
    runId: waited.id,
    agentId,
    usage: waited.usage,
    ...(parentCallId !== undefined ? { parentCallId } : {}),
  };
  publishFrame(conversationId, { event, persist: true });
  await appendEvent(conversationId, event);
}

function delegateFailureFromWait(
  waited: AgentRunResult,
  agentId: string,
): DelegateRunFailure {
  const failureClass = classifyAgentFailure(waited.status, waited.error);
  const message =
    waited.status === "error"
      ? waited.error?.message ??
        `delegate: nested run ${waited.id} failed`
      : `delegate: nested run ${waited.id} was cancelled`;
  return {
    ok: false,
    failureClass,
    // Auth is retryable even when the SDK omits the flag: the parent re-issues
    // the delegation, and the SDK re-mints its token on that next request.
    isRetryable:
      failureClass === "auth" ? true : isRetryableAgentFailure(waited.error),
    message,
    agentId,
  };
}

/**
 * Max in-flight nested runs in one conversation. Covers the widest known
 * fan-out with headroom; further calls wait FIFO rather than failing.
 */
export const MAX_CONCURRENT_DELEGATIONS_PER_CONVERSATION = 6;

/**
 * Process-wide backstop on in-flight nested runs. High enough that normal
 * multi-conversation use never hits it; only genuine runaway does.
 */
export const MAX_CONCURRENT_DELEGATIONS_GLOBAL = 24;

export interface DelegateToolOptions {
  sdk: AgentSdk;
  cwd: string;
  /** Conversation agent-state directory; nested stores are created under it. */
  storeDir: string;
  /**
   * Conversation that receives nested-run `subagent_update` frames. When
   * omitted, the handler still runs the nested agent but does not publish.
   */
  conversationId?: string;
  /** Project owning the parent conversation, used to resolve declared `supportingDocs`. */
  projectId?: string;
  /**
   * Cursor runtime `conversation_id` for the root agent session (its agentId).
   * Nested delegates pass their own agentId into {@link buildCustomTools}.
   */
  getCursorConversationId?: () => string | undefined;
  /** The root session's resolved custom tools. Nested spawns resolve their own role's. */
  customTools: readonly CustomToolName[];
  /** Override agents directory (tests). Defaults to the plugin `agents/`. */
  agentsDir?: string;
}

type SlotWaiter = {
  convKey: string;
  resolve: () => void;
  reject: (err: Error) => void;
};

type SlotGate = {
  inFlight: number;
  waiters: SlotWaiter[];
};

type NestedRunTracker = {
  cancelled: boolean;
  stalledBeforeFirstContent: boolean;
  cancel: () => Promise<void>;
};

const globalGate: SlotGate = { inFlight: 0, waiters: [] };
const conversationGates = new Map<string, SlotGate>();
const nestedRunsByConversation = new Map<string, Set<NestedRunTracker>>();

/** Test helper: clear process-wide concurrency accounting. */
export function resetDelegationConcurrencyForTests(): void {
  globalGate.inFlight = 0;
  globalGate.waiters.length = 0;
  conversationGates.clear();
  nestedRunsByConversation.clear();
  resetWorktreeLeasesForTests();
}

function outstandingDelegations(
  conversationId: string,
): { inFlight: number; queued: number; nestedTracked: number } {
  const gate = conversationGates.get(conversationId);
  const globalQueued = globalGate.waiters.filter(
    (w) => w.convKey === conversationId,
  ).length;
  return {
    inFlight: gate?.inFlight ?? 0,
    queued: (gate?.waiters.length ?? 0) + globalQueued,
    nestedTracked: nestedRunsByConversation.get(conversationId)?.size ?? 0,
  };
}

/** Test helper: outstanding nested work for a conversation concurrency key. */
export function conversationDelegationOutstandingForTests(
  conversationId: string,
): { inFlight: number; queued: number; nestedTracked: number } {
  return outstandingDelegations(conversationId);
}

/** Whether a conversation has a nested run holding a slot or queued for one. */
export function hasOutstandingDelegations(conversationId: string): boolean {
  const { inFlight, queued } = outstandingDelegations(conversationId);
  return inFlight > 0 || queued > 0;
}

function conversationGate(key: string): SlotGate {
  let gate = conversationGates.get(key);
  if (!gate) {
    gate = { inFlight: 0, waiters: [] };
    conversationGates.set(key, gate);
  }
  return gate;
}

function tryAcquire(convGate: SlotGate): boolean {
  if (convGate.inFlight >= MAX_CONCURRENT_DELEGATIONS_PER_CONVERSATION) {
    return false;
  }
  if (globalGate.inFlight >= MAX_CONCURRENT_DELEGATIONS_GLOBAL) {
    return false;
  }
  convGate.inFlight += 1;
  globalGate.inFlight += 1;
  return true;
}

function wakeNext(gate: SlotGate): void {
  const next = gate.waiters.shift();
  if (next) next.resolve();
}

function releaseSlot(convKey: string, convGate: SlotGate): void {
  convGate.inFlight -= 1;
  globalGate.inFlight -= 1;
  wakeNext(convGate);
  wakeNext(globalGate);
  if (convGate.inFlight === 0 && convGate.waiters.length === 0) {
    conversationGates.delete(convKey);
  }
}

/**
 * Acquire a per-conversation + global concurrency slot. Waits FIFO when either
 * limit is saturated; never fails for concurrency. Rejects when the
 * conversation's queued waiters are dropped by
 * {@link cancelConversationDelegations}.
 */
async function acquireConcurrencySlot(
  convKey: string,
): Promise<() => void> {
  const convGate = conversationGate(convKey);
  while (!tryAcquire(convGate)) {
    await new Promise<void>((resolve, reject) => {
      const waiter: SlotWaiter = { convKey, resolve, reject };
      if (convGate.inFlight >= MAX_CONCURRENT_DELEGATIONS_PER_CONVERSATION) {
        convGate.waiters.push(waiter);
      } else {
        globalGate.waiters.push(waiter);
      }
    });
  }
  return () => releaseSlot(convKey, convGate);
}

function trackNested(convKey: string, tracker: NestedRunTracker): void {
  let set = nestedRunsByConversation.get(convKey);
  if (!set) {
    set = new Set();
    nestedRunsByConversation.set(convKey, set);
  }
  set.add(tracker);
}

function untrackNested(convKey: string, tracker: NestedRunTracker): void {
  const set = nestedRunsByConversation.get(convKey);
  if (!set) return;
  set.delete(tracker);
  if (set.size === 0) nestedRunsByConversation.delete(convKey);
}

/**
 * Cancel in-flight nested runs for a conversation and drop anything still
 * queued on its concurrency gates. Intended to run before the parent run
 * settles on conversation cancel. Returns how many nested runs it cancelled
 * (queued waiters are not counted).
 */
export async function cancelConversationDelegations(
  conversationId: string,
): Promise<number> {
  const err = new Error("delegate: conversation cancelled");
  const rejected: SlotWaiter[] = [];
  const convGate = conversationGates.get(conversationId);
  if (convGate) {
    rejected.push(...convGate.waiters.splice(0));
  }
  for (let i = globalGate.waiters.length - 1; i >= 0; i--) {
    if (globalGate.waiters[i]!.convKey === conversationId) {
      rejected.push(globalGate.waiters.splice(i, 1)[0]!);
    }
  }
  for (const waiter of rejected) {
    waiter.reject(err);
  }

  const tracked = nestedRunsByConversation.get(conversationId);
  const toCancel = tracked ? [...tracked] : [];
  await Promise.all(
    toCancel.map(async (entry) => {
      entry.cancelled = true;
      try {
        await entry.cancel();
      } catch {
        // Best-effort cancel of each nested handle.
      }
    }),
  );
  return toCancel.length;
}

function requireString(
  args: Record<string, unknown>,
  key: string,
): string {
  const value = args[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`delegate: missing or invalid ${key}`);
  }
  return value;
}

/** Optional `resumeId`; absent/undefined → create path; present but invalid → error. */
function optionalResumeId(args: Record<string, unknown>): string | undefined {
  if (!("resumeId" in args) || args.resumeId === undefined) return undefined;
  if (typeof args.resumeId !== "string" || args.resumeId.length === 0) {
    throw new Error("delegate: missing or invalid resumeId");
  }
  return args.resumeId;
}

/** Optional `issueId`; absent/undefined → omit; present but invalid → error. */
function optionalIssueId(args: Record<string, unknown>): string | undefined {
  if (!("issueId" in args) || args.issueId === undefined) return undefined;
  if (typeof args.issueId !== "string" || args.issueId.length === 0) {
    throw new Error("delegate: missing or invalid issueId");
  }
  return args.issueId;
}

function requireKnownIssue(issueId: string): void {
  if (isEffortDirectory(issueId)) {
    readEffort(issueId);
    return;
  }
  try {
    readIssueOrThrow(issueId);
  } catch (err) {
    if (err instanceof IssueError && err.code === "not_found") {
      throw new Error(`delegate: unknown issue "${issueId}"`);
    }
    throw err;
  }
}

function resolveDelegateProjectId(
  options: DelegateToolOptions,
): string | undefined {
  if (options.projectId !== undefined) return options.projectId;
  if (options.conversationId && conversationExists(options.conversationId)) {
    return readConversationMeta(options.conversationId).projectId;
  }
  return undefined;
}

function nestedStorePath(storeDir: string, agentId: string): string {
  return join(storeDir, "nested", agentId);
}

/** The Mockups session is a copy of the author's runs; a failed update leaves the delegation's result alone. */
async function updateMockupAuthorSession(update: () => Promise<void>): Promise<void> {
  try {
    await update();
  } catch (err) {
    console.error("mockup author session update failed:", err);
  }
}

type ParentFrame = {
  depth: number;
  /** Delegation ids from the outermost delegation down to this one (last). */
  lineage: readonly string[];
};

function selectCustomTools(
  available: Record<string, SDKCustomTool>,
  names: readonly CustomToolName[],
): Record<string, SDKCustomTool> {
  const selected: Record<string, SDKCustomTool> = {};
  for (const name of names) {
    const tool = available[name];
    if (tool === undefined) {
      throw new Error(`delegate: custom tool ${name} is unavailable to this session`);
    }
    selected[name] = tool;
  }
  return selected;
}

/**
 * Build a session's `customTools` map, including the app-hosted `delegate`
 * bridge when its resolved runtime grants it. Each nested agent receives tools
 * closed over its parent frame so concurrent siblings do not inflate depth or
 * steal parentage from each other.
 */
export function createDelegateCustomTools(
  options: DelegateToolOptions,
): Record<string, SDKCustomTool> {
  /** Cap key when `conversationId` is omitted (one gate per tools factory). */
  const anonymousKey = `anonymous:${randomUUID()}`;
  const concurrencyKey = options.conversationId ?? anonymousKey;

  function buildCustomTools(
    parent: ParentFrame | null,
    toolNames: readonly CustomToolName[],
    getCursorConversationId?: () => string | undefined,
  ): Record<string, SDKCustomTool> {
    const customTools: Record<string, SDKCustomTool> = {
      ...createSdkBugReportTools(),
      ...createAgentReadTools(),
      ...createReviewFindingTools(options.conversationId),
    };

    // Verification stack tools are session-scoped to the app conversation;
    // the Cursor conversation_id comes from this agent session's runtime id.
    if (options.conversationId && getCursorConversationId) {
      Object.assign(
        customTools,
        createAgentStackTools({
          conversationId: options.conversationId,
          getCursorConversationId,
        }),
      );
    }

    customTools.delegations = {
      description:
        "List nested delegations for this conversation, most recent first.",
      annotations: DELEGATIONS_TOOL_ANNOTATIONS,
      outputSchema: toolOutputSchema(delegationsListingSchema),
      inputSchema: {
        type: "object",
        properties: {},
      },
      execute: async (): Promise<DelegationsListing> => {
        if (
          !options.conversationId ||
          !conversationExists(options.conversationId)
        ) {
          return { delegations: [] };
        }
        const meta = readConversationMeta(options.conversationId);
        if (!meta.agentId) {
          return { delegations: [] };
        }
        const delegations = readDelegations(options.conversationId)
          .slice()
          .reverse()
          .map(
            ({
              delegationId,
              agentId,
              role,
              model,
              at,
              parentDelegationId,
              end,
            }) => ({
              delegationId,
              agentId,
              role,
              model,
              at,
              ...(parentDelegationId !== undefined
                ? { parentDelegationId }
                : {}),
              ...(end !== undefined ? { end } : {}),
            }),
          );
        return {
          root: { agentId: meta.agentId },
          delegations,
        };
      },
    };

    customTools.delegate = {
      description:
        "Delegate work to a named role. The app selects the role's pinned model, except that issue-tracker-implementor spawned for a Task runs on that Task's resolved model and issue-tracker-planner spawned for an Effort runs on that Effort's resolved model. Returns ok: true with agentId and reply on success; ok: false with failureClass (auth | agent-failed | cancelled | host-process-died | model-unavailable | stalled-before-first-token | transport-exhausted), isRetryable, message, and agentId (omitted on model-unavailable, when no nested agent starts) on a runtime failure. Caller errors throw — including missing Task/Effort scores, a `worktree: exclusive` role (implementor, git) delegated without a Task/Story issueId, or while an unrelated delegation holds that Story's worktree; the holder's own nested delegations may share it.",
      annotations: DELEGATE_TOOL_ANNOTATIONS,
      outputSchema: toolOutputSchema(delegateResultSchema),
      inputSchema: {
        type: "object",
        properties: {
          role: {
            type: "string",
            description: "Spawnable role name (agents/<role>.md).",
          },
          prompt: {
            type: "string",
            description: "Task prompt for the nested agent.",
          },
          resumeId: {
            type: "string",
            description:
              "Existing nested agent id to re-enter. When set, resumes that agent instead of creating one.",
          },
          issueId: {
            type: "string",
            description: "Tracker issue this run is being spawned for.",
          },
        },
        required: ["role", "prompt"],
      },
      execute: async (args, context) => {
        assertGuestAllowsAgentLaunch(GUEST_REFUSED_DELEGATE);
        const role = requireString(args, "role");
        const prompt = requireString(args, "prompt");
        const resumeId = optionalResumeId(args);
        const issueId = optionalIssueId(args);
        if (issueId !== undefined) {
          requireKnownIssue(issueId);
        }

        const attemptedDepth = (parent?.depth ?? 0) + 1;
        if (attemptedDepth > MAX_DELEGATION_DEPTH) {
          throw new Error(
            `delegate: maximum delegation depth is ${MAX_DELEGATION_DEPTH} (attempted depth ${attemptedDepth})`,
          );
        }

        const agentsDir = options.agentsDir;

        assertDelegableRole(role, agentsDir);
        const resolvedModel = resolveDelegateModel(role, issueId, agentsDir);
        if (!resolvedModel.ok) {
          return resolvedModel;
        }
        const { pinId, selection } = resolvedModel;
        const projectId = resolveDelegateProjectId(options);
        const runtime = resolveRoleRuntime(
          role,
          {
            fresh: resumeId === undefined,
            ...(options.conversationId !== undefined
              ? { conversationId: options.conversationId }
              : {}),
            ...(projectId !== undefined ? { projectId } : {}),
          },
          agentsDir,
        );
        const fullPrompt = withInject(runtime.inject, prompt);

        const delegationId = randomUUID();
        const ancestorDelegationIds = parent?.lineage ?? [];
        const lineage = [...ancestorDelegationIds, delegationId];
        const releaseWorktree = claimDelegationWorktree({
          role,
          issueId,
          delegationId,
          ancestorDelegationIds,
          agentsDir,
        });
        let release: () => void;
        try {
          release = await acquireConcurrencySlot(concurrencyKey);
        } catch (err) {
          releaseWorktree();
          throw err;
        }
        const tracked: NestedRunTracker = {
          cancelled: false,
          stalledBeforeFirstContent: false,
          cancel: async () => {},
        };
        trackNested(concurrencyKey, tracked);
        let handle: Awaited<ReturnType<AgentSdk["createAgent"]>> | undefined;
        let pipeline: EventPipeline | undefined;
        let parentCallId: string | undefined;
        let delegationStarted = false;
        let activeDelegationId: string | undefined;
        let endStatus: "completed" | "error" | undefined;
        let endFailureClass: AgentFailureClass | undefined;
        try {
          if (tracked.cancelled) {
            throw new Error("delegate: conversation cancelled");
          }

          const parentDelegationId = ancestorDelegationIds.at(-1);
          parentCallId =
            typeof context.toolCallId === "string" &&
            context.toolCallId.length > 0
              ? context.toolCallId
              : undefined;
          pipeline =
            options.conversationId && parentCallId
              ? new EventPipeline(options.conversationId)
              : undefined;
          const stamp = {
            delegationId,
            ...(parentDelegationId !== undefined
              ? { parentDelegationId }
              : {}),
            model: formatModelSelection(selection),
          };

          if (resumeId !== undefined) {
            const nestedStoreDir = nestedStorePath(
              options.storeDir,
              resumeId,
            );
            if (!existsSync(nestedStoreDir)) {
              throw new Error(
                `delegate: unknown or unresumable agent ${resumeId}`,
              );
            }
            // Local SDK sessionId === agentId; hooks see it as conversation_id.
            const nestedCustomTools = buildCustomTools(
              { depth: attemptedDepth, lineage },
              runtime.customTools,
              () => resumeId,
            );
            try {
              handle = await options.sdk.resumeAgent(
                resumeId,
                nestedStoreDir,
                {
                  cwd: options.cwd,
                  // Re-entry re-selects the model rather than trusting the
                  // agent to carry it: the app names the model on every turn,
                  // and a resumed local agent has no selection of its own.
                  model: selection,
                  capabilities: agentCapabilities(runtime, nestedCustomTools),
                },
              );
            } catch (err) {
              const detail =
                err instanceof Error ? err.message : String(err);
              throw new Error(
                `delegate: unknown or unresumable agent ${resumeId}: ${detail}`,
              );
            }
          } else {
            // Store path is keyed by agent id so a later resumeId can find it
            // without a side registry (and so persistence can rehydrate by id).
            const agentId = randomUUID();
            const nestedStoreDir = nestedStorePath(
              options.storeDir,
              agentId,
            );
            mkdirSync(nestedStoreDir, { recursive: true });

            const nestedCustomTools = buildCustomTools(
              { depth: attemptedDepth, lineage },
              runtime.customTools,
              () => agentId,
            );
            handle = await options.sdk.createAgent({
              cwd: options.cwd,
              model: selection,
              agentId,
              storeDir: nestedStoreDir,
              capabilities: agentCapabilities(runtime, nestedCustomTools),
            });
          }
          tracked.cancel = () => handle!.cancel();
          if (tracked.cancelled) {
            await handle.cancel();
            throw new Error("delegate: conversation cancelled");
          }

          const agentId = handle.agentId;
          const reportFailure = (
            waited: AgentRunResult,
          ): DelegateRunFailure => {
            endStatus = "error";
            if (
              tracked.stalledBeforeFirstContent &&
              !tracked.cancelled &&
              waited.status === "cancelled"
            ) {
              endFailureClass = "stalled-before-first-token";
              return {
                ok: false,
                failureClass: "stalled-before-first-token",
                isRetryable: true,
                message: `delegate: nested run ${waited.id} stalled before first content`,
                agentId,
              };
            }
            const failure = delegateFailureFromWait(waited, agentId);
            endFailureClass = failure.failureClass;
            return failure;
          };

          // conversationId doubles as a concurrency key in tests; only
          // persist when the conversation store is actually present.
          if (
            options.conversationId &&
            conversationExists(options.conversationId)
          ) {
            activeDelegationId = delegationId;
            await appendDelegation(options.conversationId, {
              delegationId,
              agentId: handle.agentId,
              role,
              model: stamp.model,
              ...(parentDelegationId !== undefined
                ? { parentDelegationId }
                : {}),
              ...(issueId !== undefined ? { issueId } : {}),
              ...(parentCallId !== undefined ? { parentCallId } : {}),
            });
            delegationStarted = true;
            if (role === MOCKUP_AUTHOR_ROLE) {
              const authorRun = {
                conversationId: options.conversationId,
                agentId: handle.agentId,
                delegationId,
              };
              await updateMockupAuthorSession(() =>
                recordMockupAuthorPrompt(authorRun, prompt, pinId),
              );
            }
          }

          const run = await handle.send(fullPrompt);
          let reply = "";
          const startedAt = Date.now();
          let heartbeat: ReturnType<typeof setInterval> | undefined;
          let firstContentTimeout: ReturnType<typeof setTimeout> | undefined;
          if (pipeline && parentCallId) {
            const livePipeline = pipeline;
            const callId = parentCallId;
            heartbeat = setInterval(() => {
              void livePipeline.emitLiveness(callId, stamp, Date.now() - startedAt);
            }, NESTED_RUN_HEARTBEAT_MS);
          }
          firstContentTimeout = setTimeout(() => {
            tracked.stalledBeforeFirstContent = true;
            void handle!.cancel();
          }, NESTED_RUN_FIRST_CONTENT_TIMEOUT_MS);
          try {
            try {
              for await (const event of run) {
                if (
                  firstContentTimeout !== undefined &&
                  isContentEvent(event)
                ) {
                  clearTimeout(firstContentTimeout);
                  firstContentTimeout = undefined;
                }
                // A tool call ends the previous assistant message. The reply
                // is the text after the last tool call, so an earlier chat
                // note stays in the transcript and out of what the parent reads.
                if (
                  event.kind === "message" &&
                  event.message.type === "tool_call"
                ) {
                  reply = "";
                } else if (
                  event.kind === "message" &&
                  event.message.type === "assistant"
                ) {
                  reply += assistantMessageText(event.message);
                }
                if (pipeline && parentCallId) {
                  await pipeline.handleDelegation(parentCallId, stamp, event);
                }
              }
              if (pipeline) await pipeline.flush();
            } catch (streamErr) {
              if (pipeline) {
                try {
                  await pipeline.flush();
                } catch {
                  // Best-effort flush after a mid-run failure.
                }
              }
              // Prefer wait()'s terminal status (e.g. cancelled) over an
              // iterator abort error, matching the conversation pump.
              const waitedAfterAbort = await run.wait();
              await persistSettledRunUsage(
                options.conversationId,
                waitedAfterAbort,
                agentId,
                parentCallId,
              );
              if (waitedAfterAbort.status === "cancelled") {
                return reportFailure(waitedAfterAbort);
              }
              if (waitedAfterAbort.status === "error") {
                return reportFailure(waitedAfterAbort);
              }
              throw streamErr;
            }

            const waited = await run.wait();
            await persistSettledRunUsage(
              options.conversationId,
              waited,
              agentId,
              parentCallId,
            );
            if (waited.status === "error") {
              return reportFailure(waited);
            }
            if (waited.status === "cancelled") {
              return reportFailure(waited);
            }
            endStatus = "completed";
            return { ok: true, agentId, reply };
          } finally {
            if (heartbeat !== undefined) clearInterval(heartbeat);
            if (firstContentTimeout !== undefined) {
              clearTimeout(firstContentTimeout);
            }
          }
        } catch (err) {
          if (delegationStarted) {
            endStatus = "error";
          }
          if (pipeline && parentCallId) {
            try {
              await pipeline.failToolCall(parentCallId, {
                name: "delegate",
                message: err instanceof Error ? err.message : String(err),
              });
            } catch {
              // Best-effort terminal event before the throw propagates.
            }
          }
          throw err;
        } finally {
          if (
            delegationStarted &&
            activeDelegationId !== undefined &&
            endStatus !== undefined &&
            options.conversationId &&
            conversationExists(options.conversationId)
          ) {
            await appendDelegationEnd(options.conversationId, {
              delegationId: activeDelegationId,
              status: endStatus,
              ...(endFailureClass !== undefined
                ? { failureClass: endFailureClass }
                : {}),
            });
            if (role === MOCKUP_AUTHOR_ROLE && handle) {
              const authorRun = {
                conversationId: options.conversationId,
                agentId: handle.agentId,
                delegationId: activeDelegationId,
              };
              const ending = {
                status: endStatus,
                ...(endFailureClass !== undefined ? { failureClass: endFailureClass } : {}),
              };
              await updateMockupAuthorSession(() =>
                recordMockupAuthorRunEnd(authorRun, ending),
              );
            }
          }
          untrackNested(concurrencyKey, tracked);
          release();
          releaseWorktree();
          if (handle) {
            try {
              await handle[Symbol.asyncDispose]();
            } catch {
              // Best-effort dispose after the reply is collected.
            }
          }
        }
      },
    };

    return coalesceCustomTools(
      selectCustomTools(customTools, toolNames),
      options.conversationId,
    );
  }

  return buildCustomTools(
    null,
    options.customTools,
    options.getCursorConversationId,
  );
}
