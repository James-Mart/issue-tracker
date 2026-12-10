import type { ModelSelection } from "@cursor/sdk";
import { existsSync, mkdirSync } from "fs";
import { join } from "path";
import { conversationsDir } from "../config.js";
import {
  clearRunLiveMarker,
  writeRunLiveMarker,
} from "./run-live.js";
import {
  agentSdk,
  CursorAgentError,
  type AgentHandle,
  type AgentImage,
  type AgentRun,
  type AgentRunResult,
  type AgentSdk,
  type AgentSteerOutcome,
} from "./agent-sdk.js";
import {
  classifyAgentFailure,
  isAuthFailureEvent,
} from "./agent-failure.js";
import { evictConversationStoreCaches } from "./agent-state-caches.js";
import { sessionAgentStateDir } from "./conversation-fork.js";
import {
  appendErrorEvent,
  appendEvent,
  appendRunCancelled,
  assembleAgentPrompt,
  listConversationIds,
  readConversationMeta,
  setPendingMessage,
  updateMeta,
} from "./conversations.js";
import {
  cancelConversationDelegations,
  createDelegateCustomTools,
  hasOutstandingDelegations,
} from "./delegate-tool.js";
import {
  publishFrame,
  releaseConversationStream,
} from "./conversation-stream.js";
import { CODE_REVIEWER_ROLE } from "./code-review-runs.js";
import { releaseCoalescedCustomTools } from "./custom-tool-coalesce.js";
import { releasePreparedAppendPaths } from "./jsonl-append.js";
import { ISSUES_TOPIC } from "./issue-events.js";
import { classifyPlacementRun } from "./placement-chain.js";
import {
  classifyReviewTaskingRun,
  failReviewTaskingClassification,
  resumeCoordinatorAfterReconciler,
} from "./review-tasking.js";
import { handleCommitSyncCheckRunEnd } from "./story-commit-sync-check.js";
import {
  classifyStandardsAssessmentRun,
  failStandardsAssessmentClassification,
  STANDARDS_ASSESSOR_ROLE,
} from "./review-standards.js";
import { publishPipelineRunEvent } from "./pipeline-runs-events.js";
import {
  EventPipeline,
  type NormalizedStep,
} from "./event-pipeline.js";
import { cancelBootingAgentStack, stopAgentStack } from "./agent-stack.js";
import { resolveConversationRunModel } from "./conversation-run-model.js";
import { IssueError } from "./errors.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import { requireLiveReviewWorktree } from "./review-worktree.js";
import { reconcileOrphanedConversation } from "./orphan-run-scrub.js";
import {
  isQuestionResearcherConversation,
  noteResearcherRunStarted,
  recordResearcherRunEnd,
  recordResearcherRunFailure,
  REVIEW_QUESTION_ROLE,
} from "./researcher-runs.js";
import {
  agentCapabilities,
  resolveRoleRuntime,
  withInject,
  type PreambleEntry,
  type RoleRuntime,
} from "./role-runtime.js";
export type { NormalizedStep };

export interface ActiveRun {
  readonly id: string;
  readonly startedAt: string;
  steer(text: string): Promise<AgentSteerOutcome>;
  wait(): Promise<AgentRunResult>;
}

export type SendPromptResult =
  | { ok: true; run: ActiveRun }
  | { ok: false; cause: "never_started"; error: CursorAgentError }
  // Already recorded on the conversation as an error event.
  | { ok: false; cause: "scrub_refused" | "model_unavailable"; message: string };

export interface SendPromptOptions {
  prompt: string;
  images?: AgentImage[];
}

export interface StartClaim {
  release(): void;
}

export interface AgentSessions {
  sendPrompt(
    conversationId: string,
    options: SendPromptOptions,
  ): Promise<SendPromptResult>;
  getActiveRun(conversationId: string): ActiveRun | undefined;
  /**
   * True from when a start is claimed until that run settles, including the
   * window before {@link getActiveRun} sees the run.
   */
  isBusy(conversationId: string): boolean;
  /**
   * Hold the conversation busy until `release()`. Release once the run start
   * settles; a started run keeps it busy from there.
   */
  claimStart(conversationId: string): StartClaim;
  /** Call `listener` each time a run on any conversation settles. */
  onRunSettled(listener: (conversationId: string) => void): void;
  listActiveRuns(): { conversationId: string }[];
  cancel(conversationId: string): Promise<boolean>;
  dispose(conversationId: string): Promise<void>;
  disposeAll(): Promise<void>;
}

/**
 * One turn in flight. `options` are what a recovery replay re-sends.
 * `isReplay` marks that replay, so a second auth failure surfaces as-is.
 */
type LiveTurn = {
  run: ActiveRun;
  options: SendPromptOptions;
  /** True when this turn is itself the one auth-failure replay. */
  isReplay: boolean;
};

type SessionEntry = {
  handle: AgentHandle;
  /** The turn in flight; absent while the session is idle. */
  turn?: LiveTurn;
  /**
   * Background streaming + persistence, one per run until it settles. An auth
   * replay or a pending-message hand-off starts its pump from inside the
   * previous one, so more than one can be live.
   */
  pumps: Set<Promise<void>>;
  /** Armed only while the session is idle. */
  idleTimer?: ReturnType<typeof setTimeout>;
  /** A fresh create's preamble, attached to the first send that starts a run. */
  pendingInject: readonly PreambleEntry[];
  storeDir: string;
  /**
   * The agent is one another conversation delegated to and resumes from the
   * same store, so this handle must not outlive the run that opened it.
   */
  sharesDelegatedAgent: boolean;
};

/**
 * A session idle this long is torn down. The next prompt resumes the stored
 * agent id from disk, the same path a server restart takes.
 */
export const AGENT_SESSION_IDLE_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * The SDK surfaces a failed turn as `Connection failed repeatedly` — an in-band
 * error string we do not special-case here (unlike auth failure text in
 * `agent-failure.ts`). When that text appears, check server logs:
 * `http2-diagnostics` may already show `rstCode=11`
 * (`NGHTTP2_ENHANCE_YOUR_CALM`), meaning the peer refused an oversized request
 * rather than a network fault. A conversation already over the HTTP/2 ceiling
 * is only recoverable by continuing in a fresh conversation seeded with a
 * summary.
 */

/** Breathing room before re-entering, in case the rejection was a server-side blip. */
const AUTH_RETRY_DELAY_MS = 1000;

const SCRUB_REFUSED_MESSAGE =
  "Couldn't clear the previous run. Send was refused.";

function isAuthFailureResult(result: AgentRunResult): boolean {
  return classifyAgentFailure(result.status, result.error) === "auth";
}

/** A turn, or the streaming tail of one, has not settled yet. */
function hasRunInFlight(entry: SessionEntry): boolean {
  return entry.turn !== undefined || entry.pumps.size > 0;
}

function conversationDir(conversationId: string): string {
  return join(conversationsDir, conversationId);
}

/** Tell issue readers that sessions or runs on `issueId` changed. */
export function publishPlanningRunIssueFrame(issueId: string): void {
  publishFrame(ISSUES_TOPIC, {
    event: { type: "change", id: issueId, scope: "planning-run" },
    persist: false,
  });
}

export { isRunLive } from "./run-live.js";

/** Roles that run in their review's live checkout, by the name a refusal gives them. */
const REVIEW_CHECKOUT_ROLES = new Map([
  [REVIEW_QUESTION_ROLE, "question researcher"],
  [STANDARDS_ASSESSOR_ROLE, "standards assessor"],
  [CODE_REVIEWER_ROLE, "code reviewer"],
]);

/**
 * Build a session manager. Tests inject a fake {@link AgentSdk}; production
 * uses the real boundary singleton.
 */
export function conversationWorkingDirectory(meta: {
  role?: string;
  issueId?: string;
  projectId: string;
}): string {
  const reviewRole = meta.role && REVIEW_CHECKOUT_ROLES.get(meta.role);
  if (!reviewRole) return requireProjectWorkspace(meta.projectId);
  if (!meta.issueId) {
    throw new IssueError("validation", `${reviewRole} requires a review`);
  }
  return requireLiveReviewWorktree(meta.issueId);
}

export function createAgentSessions(sdk: AgentSdk = agentSdk): AgentSessions {
  const sessions = new Map<string, SessionEntry>();
  /** Sessions being created or resumed, so concurrent prompts share one handle. */
  const openings = new Map<string, Promise<SessionEntry>>();
  /**
   * Idle teardowns still releasing a session already removed from `sessions`.
   * Only idle ones: a delete or shutdown teardown awaits the pump, and a pump
   * tail can reopen the session, which must not wait on that same teardown.
   */
  const teardowns = new Map<string, Promise<void>>();
  /** Outstanding start claims per conversation. */
  const startClaims = new Map<string, number>();
  const runSettledListeners: ((conversationId: string) => void)[] = [];

  function claimStart(conversationId: string): StartClaim {
    startClaims.set(conversationId, (startClaims.get(conversationId) ?? 0) + 1);
    let released = false;
    return {
      release() {
        if (released) {
          throw new Error(
            `start claim on conversation "${conversationId}" was already released`,
          );
        }
        released = true;
        const remaining = startClaims.get(conversationId)! - 1;
        if (remaining > 0) startClaims.set(conversationId, remaining);
        else startClaims.delete(conversationId);
      },
    };
  }

  function isBusy(conversationId: string): boolean {
    if (startClaims.has(conversationId)) return true;
    const entry = sessions.get(conversationId);
    return entry !== undefined && hasRunInFlight(entry);
  }

  /** `model` is what a session not yet open opens with; an open one keeps its own. */
  async function ensureHandle(
    conversationId: string,
    model: ModelSelection,
  ): Promise<{ handle: AgentHandle; entry: SessionEntry }> {
    const existing = sessions.get(conversationId);
    if (existing) return { handle: existing.handle, entry: existing };

    let opening = openings.get(conversationId);
    if (!opening) {
      opening = openSession(conversationId, model).finally(() => {
        openings.delete(conversationId);
      });
      openings.set(conversationId, opening);
    }
    const entry = await opening;
    return { handle: entry.handle, entry };
  }

  async function openSession(
    conversationId: string,
    model: ModelSelection,
  ): Promise<SessionEntry> {
    // Resuming while the previous handle is still disposing would race its
    // cache eviction and leave two live handles on one agent-state store.
    await teardowns.get(conversationId);

    const meta = readConversationMeta(conversationId);
    const cwd = conversationWorkingDirectory(meta);
    const storeDir = sessionAgentStateDir(meta);
    const sharesDelegatedAgent = meta.delegatedFrom !== undefined;
    if (!existsSync(storeDir)) {
      mkdirSync(storeDir, { recursive: true });
    }

    // Local SDK sessionId === agentId; preToolUse stdin conversation_id is that
    // value. Tools close over this ref so create can fill it after Agent.create.
    const cursorConversationIdRef: { current: string | undefined } = {
      current: meta.agentId,
    };
    const capabilitiesFor = (runtime: RoleRuntime) =>
      agentCapabilities(
        runtime,
        createDelegateCustomTools({
          sdk,
          cwd,
          storeDir,
          conversationId,
          projectId: meta.projectId,
          getCursorConversationId: () => cursorConversationIdRef.current,
          customTools: runtime.customTools,
        }),
      );

    let pendingInject: readonly PreambleEntry[] = [];
    const create = async (): Promise<AgentHandle> => {
      const runtime = resolveRoleRuntime(meta.role, {
        fresh: true,
        conversationId,
        projectId: meta.projectId,
      });
      const created = await sdk.createAgent({
        cwd,
        model,
        storeDir,
        capabilities: capabilitiesFor(runtime),
      });
      pendingInject = runtime.inject;
      cursorConversationIdRef.current = created.agentId;
      await updateMeta(conversationId, { agentId: created.agentId });
      return created;
    };

    let handle: AgentHandle;
    if (meta.agentId) {
      const runtime = resolveRoleRuntime(meta.role, {
        fresh: false,
        conversationId,
        projectId: meta.projectId,
      });
      try {
        handle = await sdk.resumeAgent(meta.agentId, storeDir, {
          cwd,
          model,
          capabilities: capabilitiesFor(runtime),
        });
      } catch (err) {
        // A fresh agent here would replace the delegated one for both
        // conversations, so the delegated agent's context must not be dropped.
        if (sharesDelegatedAgent) {
          throw new IssueError(
            "conflict",
            `agent "${meta.agentId}" delegated from conversation "${meta.delegatedFrom}" could not be resumed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        handle = await create();
        await appendEvent(conversationId, {
          type: "error",
          // Starting over is silent from the user's side, so the reason has to
          // travel with it — a resume that fails every time looks like a fresh
          // conversation rather than a bug.
          message:
            "The previous agent session could not be resumed; earlier agent-side context was lost. " +
            `Reason: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    } else {
      handle = await create();
    }

    const entry: SessionEntry = {
      handle,
      pumps: new Set(),
      pendingInject,
      storeDir,
      sharesDelegatedAgent,
    };
    sessions.set(conversationId, entry);
    return entry;
  }

  async function bestEffortAgentStack(
    conversationId: string,
    failure: string,
    step: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await step();
    } catch (err) {
      // Continue disposing even if stack cleanup fails.
      console.error(`${failure} for conversation ${conversationId}`, err);
    }
  }

  async function tearDownEntry(
    conversationId: string,
    entry: SessionEntry,
  ): Promise<void> {
    try {
      await cancelConversationDelegations(conversationId);
    } catch {
      // Continue disposing even if nested cancel fails.
    }
    try {
      if (entry.turn) await entry.handle.cancel();
    } catch {
      // Continue disposing even if cancel fails.
    }
    // Best-effort — pump errors are handled internally.
    await Promise.allSettled(entry.pumps);
    try {
      await entry.handle[Symbol.asyncDispose]();
    } catch {
      // Best-effort dispose.
    }
    evictConversationStoreCaches(entry.storeDir);
  }

  function releaseConversationEphemeralState(conversationId: string): void {
    releaseCoalescedCustomTools(conversationId);
    releaseConversationStream(conversationId);
    releasePreparedAppendPaths(conversationDir(conversationId));
  }

  async function tearDown(
    conversationId: string,
    entry: SessionEntry,
  ): Promise<void> {
    stopIdleClock(entry);
    sessions.delete(conversationId);
    try {
      // tearDownEntry waits on the turn pump, which can be inside agent_stack_start.
      await bestEffortAgentStack(
        conversationId,
        "failed to cancel booting agent stack",
        () => cancelBootingAgentStack(conversationId),
      );
      await tearDownEntry(conversationId, entry);
      await bestEffortAgentStack(conversationId, "failed to stop agent stack", () =>
        stopAgentStack(conversationId),
      );
    } finally {
      releaseConversationEphemeralState(conversationId);
    }
  }

  function tearDownIdle(conversationId: string, entry: SessionEntry): void {
    const done = tearDown(conversationId, entry)
      // Nothing awaits a timer-driven teardown, and a failed one leaves nothing
      // the next prompt depends on: it resumes from disk either way.
      .catch((err) => {
        console.error(
          `idle teardown failed for conversation ${conversationId}`,
          err,
        );
      })
      .finally(() => {
        teardowns.delete(conversationId);
      });
    teardowns.set(conversationId, done);
  }

  function stopIdleClock(entry: SessionEntry): void {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = undefined;
  }

  /**
   * (Re)start the idle clock once the session has no turn and no pump left.
   * A nested delegation still in flight at the deadline defers teardown by
   * another full timeout rather than cancelling it. A session sharing a
   * delegated agent is torn down as soon as it idles.
   */
  function startIdleClock(conversationId: string, deferred = false): void {
    const entry = sessions.get(conversationId);
    if (!entry || hasRunInFlight(entry)) return;
    stopIdleClock(entry);
    entry.idleTimer = setTimeout(
      () => {
        entry.idleTimer = undefined;
        if (hasOutstandingDelegations(conversationId)) {
          startIdleClock(conversationId, true);
          return;
        }
        tearDownIdle(conversationId, entry);
      },
      entry.sharesDelegatedAgent && !deferred ? 0 : AGENT_SESSION_IDLE_TIMEOUT_MS,
    );
    entry.idleTimer.unref();
  }

  /** Stream one run into the transcript, reporting any in-band auth failure. */
  async function pumpEvents(
    conversationId: string,
    agentRun: AgentRun,
  ): Promise<{ sawAuthFailure: boolean }> {
    const pipeline = new EventPipeline(conversationId);
    let sawAuthFailure = false;
    try {
      for await (const event of agentRun) {
        if (!sawAuthFailure && isAuthFailureEvent(event)) sawAuthFailure = true;
        await pipeline.handle(event);
      }
      await pipeline.flush();
    } catch {
      try {
        await pipeline.flush();
      } catch {
        // Best-effort flush after a mid-run failure.
      }
    }
    return { sawAuthFailure };
  }

  /**
   * Prefer the boundary's terminal result (finished / error / cancelled) over a
   * synthesized status — the iterator aborting must not mask e.g. `cancelled`
   * after cancel().
   */
  async function settleResult(agentRun: AgentRun): Promise<AgentRunResult> {
    try {
      return await agentRun.wait();
    } catch (err) {
      return {
        id: agentRun.id,
        status: "error",
        error: { message: err instanceof Error ? err.message : String(err) },
      };
    }
  }

  /**
   * Replay the failed turn once, on the same handle, with the same options.
   *
   * A streaming call that fails unauthenticated invalidates the SDK's cached
   * access token, so the next request re-mints. The SDK does not retry that
   * streaming call itself. One replay covers an expired token; a second auth
   * failure is a revoked or invalid key and surfaces as-is (`isReplay`).
   */
  async function recoverFromAuthFailure(
    conversationId: string,
    options: SendPromptOptions,
  ): Promise<ActiveRun | undefined> {
    const notice = {
      type: "status" as const,
      status: "RETRYING",
      message:
        "The agent session's access token had expired. Reconnected and resumed the conversation.",
    };
    publishFrame(conversationId, { event: notice, persist: true });
    await appendEvent(conversationId, notice);

    await new Promise((resolve) => setTimeout(resolve, AUTH_RETRY_DELAY_MS));

    const reentered = await sendPromptInternal(conversationId, options, true);
    return reentered.ok ? reentered.run : undefined;
  }

  async function sendPromptInternal(
    conversationId: string,
    options: SendPromptOptions,
    isReplay: boolean,
  ): Promise<SendPromptResult> {
    const claim = claimStart(conversationId);
    const live = sessions.get(conversationId);
    if (live) stopIdleClock(live);
    try {
      return await startTurn(conversationId, options, isReplay);
    } finally {
      claim.release();
      // A send that never started a run leaves the session idle again.
      startIdleClock(conversationId);
    }
  }

  async function startTurn(
    conversationId: string,
    options: SendPromptOptions,
    isReplay: boolean,
  ): Promise<SendPromptResult> {
    const { prompt, images } = options;

    // A missing conversation is not a scrub failure; surface that error as-is.
    const storedModel = readConversationMeta(conversationId).model;
    try {
      await reconcileOrphanedConversation(conversationId);
    } catch (err) {
      console.error(
        `orphaned run scrub failed for conversation ${conversationId}:`,
        err,
      );
      await appendErrorEvent(conversationId, SCRUB_REFUSED_MESSAGE);
      return {
        ok: false,
        cause: "scrub_refused",
        message: SCRUB_REFUSED_MESSAGE,
      };
    }

    const resolved = resolveConversationRunModel(storedModel);
    if (!resolved.ok) {
      await appendErrorEvent(conversationId, resolved.message);
      return { ok: false, cause: "model_unavailable", message: resolved.message };
    }
    const { model } = resolved;

    let handle: AgentHandle;
    let entry: SessionEntry;
    try {
      ({ handle, entry } = await ensureHandle(conversationId, model));
    } catch (err) {
      if (err instanceof CursorAgentError) {
        return { ok: false, cause: "never_started", error: err };
      }
      throw err;
    }

    // An open session keeps the model it opened with, so every send names the
    // stored one for a model switch to reach it.
    const sendOptions = { model };
    const text = withInject(entry.pendingInject, prompt);
    const message = images && images.length > 0 ? { text, images } : text;

    let agentRun: AgentRun;
    try {
      agentRun = await handle.send(message, sendOptions);
      entry.pendingInject = [];
    } catch (err) {
      if (err instanceof CursorAgentError) {
        return { ok: false, cause: "never_started", error: err };
      }
      throw err;
    }

    let settleWait!: (result: AgentRunResult) => void;
    const waitPromise = new Promise<AgentRunResult>((resolve) => {
      settleWait = resolve;
    });

    const activeRun: ActiveRun = {
      id: agentRun.id,
      startedAt: new Date().toISOString(),
      steer: (text) => agentRun.steer(text),
      wait: () => waitPromise,
    };
    const turn: LiveTurn = {
      run: activeRun,
      options,
      isReplay,
    };
    entry.turn = turn;
    writeRunLiveMarker(conversationId, activeRun.startedAt);
    publishPipelineRunEvent("started", conversationId);

    publishFrame(conversationId, {
      event: { type: "run", status: "started", runId: agentRun.id },
      persist: false,
    });
    const runMeta = readConversationMeta(conversationId);
    if (isQuestionResearcherConversation(runMeta)) {
      noteResearcherRunStarted(conversationId, activeRun.startedAt);
    }
    if (runMeta.issueId) {
      publishPlanningRunIssueFrame(runMeta.issueId);
    }

    const drain = async (): Promise<void> => {
      const { sawAuthFailure } = await pumpEvents(conversationId, agentRun);

      publishFrame(conversationId, {
        event: { type: "run", status: "finished", runId: agentRun.id },
        persist: false,
      });

      const result = await settleResult(agentRun);
      if (result.usage) {
        const usageEvent = {
          type: "run_usage" as const,
          runId: result.id,
          agentId: entry.handle.agentId,
          usage: result.usage,
        };
        publishFrame(conversationId, { event: usageEvent, persist: true });
        await appendEvent(conversationId, usageEvent);
      }
      const replaysAuth =
        !isReplay && (sawAuthFailure || isAuthFailureResult(result));
      if (!replaysAuth && isQuestionResearcherConversation(runMeta)) {
        // A throw here would leave `wait()` unsettled for every caller.
        try {
          await recordResearcherRunFailure(conversationId, result);
        } catch (err) {
          console.error(
            `failed to record researcher run failure for ${conversationId}:`,
            err,
          );
        }
      } else if (!replaysAuth && result.status !== "finished") {
        try {
          if (result.status === "cancelled") {
            await appendRunCancelled(conversationId);
          } else {
            await appendErrorEvent(
              conversationId,
              result.error?.message || "The run ended with an error.",
            );
          }
        } catch (err) {
          // A throw here would leave `wait()` unsettled for every caller.
          console.error(`failed to record run end for ${conversationId}:`, err);
        }
      }
      const thisTurnEnded = entry.turn === turn;
      if (thisTurnEnded) {
        entry.turn = undefined;
        clearRunLiveMarker(conversationId);
        publishPipelineRunEvent("finished", conversationId);
      }
      // After the marker clears, so issue readers refetching on this frame see the run settled.
      if (runMeta.issueId) {
        publishPlanningRunIssueFrame(runMeta.issueId);
      }

      // One replay. A second auth failure surfaces as the replay's own result.
      if (replaysAuth) {
        const replacement = await recoverFromAuthFailure(
          conversationId,
          options,
        );
        if (replacement) {
          settleWait(await replacement.wait());
          return;
        }
      }

      let handedOff = false;
      if (result.status === "finished") {
        const meta = readConversationMeta(conversationId);
        const pending = meta.pendingMessage;
        if (pending) {
          await setPendingMessage(conversationId, null);
          await appendEvent(conversationId, {
            type: "prompt",
            text: pending.text,
            ...(pending.attachments?.length
              ? { attachments: pending.attachments }
              : {}),
          });
          const assembled = await assembleAgentPrompt(
            conversationId,
            pending.text,
            pending.attachments,
          );
          const fired = await sendPromptInternal(
            conversationId,
            {
              prompt: assembled.prompt,
              ...(assembled.images ? { images: assembled.images } : {}),
            },
            false,
          );
          if (fired.ok) {
            handedOff = true;
          } else {
            await setPendingMessage(
              conversationId,
              pending.text,
              pending.attachments,
            );
            if (fired.cause === "never_started") {
              await appendErrorEvent(conversationId, fired.error.message);
            }
          }
        }
      }

      if (!handedOff) {
        let classified = false;
        const outcome = {
          status: result.status,
          errorMessage: result.error?.message,
        };
        const classifierSessions = {
          getActiveRun: (id: string) => sessions.get(id)?.turn?.run,
          sendPrompt: (id: string, options: { prompt: string }) =>
            sendPromptInternal(id, options, false),
          isBusy,
          claimStart,
        };
        try {
          classified = await classifyReviewTaskingRun(
            conversationId,
            outcome,
            classifierSessions,
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.error(
            `review tasking classification failed for conversation ${conversationId}`,
            err,
          );
          try {
            classified = failReviewTaskingClassification(conversationId, message);
          } catch (markErr) {
            console.error(
              `review tasking failure was not recorded for conversation ${conversationId}`,
              markErr,
            );
          }
        }
        if (!classified && entry.turn === undefined) {
          classified = await handleCommitSyncCheckRunEnd(
            conversationId,
            outcome,
            classifierSessions,
          );
        }
        // Submit can resume the assessor as soon as this turn clears; that newer
        // run owns the outcome of the phase it started.
        if (!classified && entry.turn === undefined) {
          try {
            classified = await resumeCoordinatorAfterReconciler(
              conversationId,
              classifierSessions,
            );
          } catch (err) {
            // Tasking is already recorded done. A failed coordinator resume
            // must not abort run-end handling; placement may still own the run.
            console.error(
              `reconciler follow-up failed for conversation ${conversationId}`,
              err,
            );
          }
        }
        if (!classified && entry.turn === undefined) {
          try {
            classified = await classifyPlacementRun(conversationId, outcome);
          } catch (err) {
            console.error(
              `placement classification failed for conversation ${conversationId}`,
              err,
            );
          }
        }
        if (!classified && entry.turn === undefined) {
          try {
            classified = classifyStandardsAssessmentRun(conversationId, outcome);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            console.error(
              `standards assessment classification failed for conversation ${conversationId}`,
              err,
            );
            try {
              classified = failStandardsAssessmentClassification(
                conversationId,
                message,
              );
            } catch (markErr) {
              console.error(
                `standards assessment failure was not recorded for conversation ${conversationId}`,
                markErr,
              );
            }
          }
        }
        if (classified && runMeta.issueId) {
          publishPlanningRunIssueFrame(runMeta.issueId);
        }
      }

      if (
        thisTurnEnded &&
        !handedOff &&
        entry.turn === undefined &&
        isQuestionResearcherConversation(runMeta)
      ) {
        try {
          recordResearcherRunEnd(conversationId, activeRun.startedAt);
        } catch (err) {
          // A throw here would leave `wait()` unsettled for every caller.
          console.error(
            `failed to record researcher run end for ${conversationId}:`,
            err,
          );
        }
        if (runMeta.issueId) {
          try {
            const { syncReviewWorktree } = await import("./review-worktree-sync.js");
            await syncReviewWorktree(runMeta.issueId, "auto");
          } catch (err) {
            // The run has already ended. A checkout failure must not leave wait() unsettled.
            console.error(
              `review worktree sync failed for ${runMeta.issueId}:`,
              err,
            );
          }
          publishPlanningRunIssueFrame(runMeta.issueId);
        }
      }

      settleWait(result);
    };

    const pump = drain().finally(() => {
      entry.pumps.delete(pump);
      startIdleClock(conversationId);
      for (const listener of runSettledListeners) listener(conversationId);
    });
    entry.pumps.add(pump);

    return { ok: true, run: activeRun };
  }

  return {
    sendPrompt(conversationId, options) {
      return sendPromptInternal(conversationId, options, false);
    },

    getActiveRun(conversationId) {
      return sessions.get(conversationId)?.turn?.run;
    },

    isBusy,
    claimStart,

    onRunSettled(listener) {
      runSettledListeners.push(listener);
    },

    listActiveRuns() {
      return listConversationIds()
        .filter((conversationId) => sessions.get(conversationId)?.turn?.run)
        .map((conversationId) => ({ conversationId }));
    },

    async cancel(conversationId) {
      const entry = sessions.get(conversationId);
      if (!entry?.turn) return false;
      // Nested first so queued/in-flight delegations stop before the parent
      // run settles from its own cancel.
      await cancelConversationDelegations(conversationId);
      await entry.handle.cancel();
      return true;
    },

    async dispose(conversationId) {
      const entry = sessions.get(conversationId);
      const idleTeardown = teardowns.get(conversationId);
      if (entry) await tearDown(conversationId, entry);
      else if (idleTeardown) await idleTeardown;
      else {
        await bestEffortAgentStack(conversationId, "failed to stop agent stack", () =>
          stopAgentStack(conversationId),
        );
        releaseConversationEphemeralState(conversationId);
      }
    },

    async disposeAll() {
      const entries = [...sessions.entries()];
      const inProgress = [...teardowns.values()];
      await Promise.all([
        ...inProgress,
        ...entries.map(([conversationId, entry]) =>
          tearDown(conversationId, entry),
        ),
      ]);
    },
  };
}

/** Production singleton — wired into server shutdown via {@link disposeAll}. */
export const agentSessions: AgentSessions = createAgentSessions();
