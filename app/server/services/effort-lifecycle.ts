import {
  isReadyToLandStory,
  isWorkRootFinished,
} from "../../src/features/issues/lib/derived.js";
import {
  EFFORT_ASK_KINDS,
  effortAsk,
  shapeGateAsk,
  type EffortAsk,
} from "../../src/features/issues/lib/effort-asks.js";
import {
  STAGE_IDS,
  STAGE_STATES,
  type EffortLifecycle,
  type LandedRoot,
  type LifecycleAction,
  type LifecycleArchivedRoot,
  type LifecycleSettingsField,
  type LifecycleStage,
  type LifecycleSupersededRoot,
  type LifecycleWait,
  type RootState,
  type StageId,
  type StageState,
} from "../../src/features/issues/lib/effort-lifecycle.js";
import { effortChannelDecompose } from "../../src/features/issues/lib/effort-work.js";
import type { PullRequestMerge } from "../../src/features/issues/lib/pull-request-summary.js";
import type { DecomposerSlot } from "../decomposer-slots.js";
import { isHumanLandMergePolicy } from "../fields.js";
import type {
  ConversationChannel,
  DerivedState,
  Issue,
  LastTurn,
  OutlineSessionRole,
} from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import {
  actionsOutOf,
  EFFORT_TRANSITIONS,
  ROOT_TRANSITIONS,
  type EffortPhase,
  type LifecycleActionId,
} from "./effort-lifecycle-machine.js";
import type { EffortContents } from "./effort-board.js";
import {
  partitionEffortWorkRoots,
  projectArchivedWorkRoots,
} from "./effort-work-root-groups.js";
import type { RootShapeFacts } from "./proposal-slot-store.js";
import { finishedOpenStories, storyIsOpen } from "./work-root-coverage.js";

type Root = EffortContents["roots"][number];
type Story = EffortContents["stories"][number];

/** One conversation the Effort's stages may own. */
export type LifecycleSession = {
  id: string;
  /** Role label the session switcher and wait asks name it by. */
  role: string;
  channel: ConversationChannel;
  outlineRole?: OutlineSessionRole;
  issueId: string;
  archived: boolean;
  createdAt: string;
  lastTurn?: LastTurn;
  live?: { startedAt: string; activity: string };
};

/** Stored facts and live runs the lifecycle is derived from. */
export type LifecycleFacts = EffortContents & {
  effort: Effort;
  issues: Issue[];
  derived: Record<string, DerivedState>;
  hasIdea: boolean;
  latestOutline?: number;
  /** Sessions on the Effort's outline channels and its roots' implementing channel, oldest first. */
  sessions: LifecycleSession[];
  /** The mockup author's recorded author run is still `running`. */
  mockupDraftOpen: boolean;
  /** Stored proposal slots and fill session of this work root. */
  shapeOf: (root: Root) => RootShapeFacts;
  /** The merge button the Story page shows for this Story's pull request, if any. */
  storyMerge: (story: Story) => PullRequestMerge | undefined;
  /** Whether a source work root currently has a live or starting coordinator run. */
  sourceHasLiveCoordinator: (sourceId: string) => boolean;
};

type ShapingStatus = {
  /** At least one proposal slot holds a proposal waiting for Approve. */
  ready: boolean;
  /** A decomposer tied to a proposal slot or post-apply fill is live. */
  running: boolean;
  /**
   * Shaping (shape or fill) stopped without a ready proposal or live shaping
   * run. It is `failed` only when every shaping decomposer ended failed, and
   * `cancelled` otherwise; `session` is the decomposer that stopped last.
   */
  stopped?: { outcome: "failed" | "cancelled"; session: LifecycleSession };
  /**
   * A Retry for each decomposer that stopped without a ready proposal. Each
   * continues that decomposer alone.
   */
  retries: LifecycleAction[];
  /** True while active proposal slots have at least one ready or live slot. */
  suppressesStageFailure: boolean;
};

const NO_SHAPING: ShapingStatus = {
  ready: false,
  running: false,
  retries: [],
  suppressesStageFailure: false,
};

type Context = LifecycleFacts & {
  /** The roots the Effort's checks count: unarchived and not superseded. */
  countedRoots: Root[];
  /** The one active root: unarchived, unmerged, and not superseded. */
  openRoot?: Root;
  /** The open root, or the latest merged root when none is open. */
  currentRoot?: Root;
  /** Landing facts for `currentRoot` when it is merged. */
  currentLanded?: LandedRoot;
  /** Superseded unarchived unmerged work roots, newest to oldest. */
  supersededRoots: LifecycleSupersededRoot[];
  /** Merged unarchived work roots other than `currentRoot`, newest first. */
  history: EffortLifecycle["history"];
  /** Archived work roots of the Effort, newest first. */
  archivedRoots: LifecycleArchivedRoot[];
  /** Sessions owned by the Work root stage. */
  workRootOwned: LifecycleSession[];
  /** Shaping and fill state of the open work root. */
  shaping: ShapingStatus;
  rootState?: RootState;
  /** The newest unarchived implementing session on the current root. */
  coordinator?: LifecycleSession;
  phase: EffortPhase;
};

type WaitCandidate = { wait: LifecycleWait; ask?: EffortAsk };

/** What a stage's state is chosen from, in STAGE_STATES precedence. */
type StageFacts = {
  owned: LifecycleSession[];
  /** The failed session that makes this stage read `failed`, when any. */
  failed?: LifecycleSession;
  /** Agent waits, then next steps, then flags. The first is the wait the stage shows. */
  candidates: WaitCandidate[];
  running: boolean;
  paused?: boolean;
  done: boolean;
  /** Why the stage is skipped, when it is. */
  skipped?: string;
  emptyReason?: string;
  actions: LifecycleAction[];
  settings?: LifecycleStage["settings"];
};

const ACTIONS: Record<LifecycleActionId, LifecycleAction> = {
  plan: { label: "Plan…", tone: "primary", destination: { kind: "dialog", dialog: "plan" } },
  decompose: {
    label: "Decompose…",
    tone: "primary",
    destination: { kind: "dialog", dialog: "decompose" },
  },
  redecompose: {
    label: "Redecompose…",
    tone: "primary",
    destination: { kind: "dialog", dialog: "redecompose" },
  },
  update: { label: "Update…", tone: "primary", destination: { kind: "dialog", dialog: "update" } },
  reconcile: {
    label: "Reconcile only…",
    tone: "quiet",
    destination: { kind: "dialog", dialog: "reconcile" },
  },
  polish: {
    label: "Polish only…",
    tone: "quiet",
    destination: { kind: "dialog", dialog: "polish" },
  },
  derive: {
    label: "Derive work root…",
    tone: "quiet",
    destination: { kind: "dialog", dialog: "derive" },
  },
  queue: {
    label: "Queue",
    tone: "primary",
    destination: { kind: "immediate", effect: "queue-root" },
  },
  pause: {
    label: "Pause",
    tone: "quiet",
    destination: { kind: "immediate", effect: "pause-root" },
  },
  resume: {
    label: "Resume",
    tone: "primary",
    destination: { kind: "immediate", effect: "resume-root" },
  },
};

const WRITE_OUTLINE_FROM_CODE: LifecycleAction = {
  label: "Write outline from code",
  tone: "quiet",
  destination: { kind: "immediate", effect: "write-outline-from-code" },
};

const PLACEMENT_ROLES: ReadonlySet<OutlineSessionRole | undefined> = new Set([
  "decomposer",
  "reconcile",
  "reconciler",
  "polish",
]);

/** Outline owns planning, mockups, the describer, and the outline check; Work root the rest. */
function ownerOf(session: LifecycleSession): "outline" | "workRoot" {
  if (session.channel === "implementing") return "workRoot";
  return PLACEMENT_ROLES.has(session.outlineRole) ? "workRoot" : "outline";
}

/** Idle and unarchived, with its last turn the agent's. */
function waitsOnHuman(session: LifecycleSession | undefined): session is LifecycleSession {
  return (
    session !== undefined &&
    !session.archived &&
    session.live === undefined &&
    session.lastTurn?.end === "agent"
  );
}

function newestOpen(
  sessions: readonly LifecycleSession[],
  matches: (session: LifecycleSession) => boolean,
): LifecycleSession | undefined {
  for (let i = sessions.length - 1; i >= 0; i--) {
    if (!sessions[i].archived && matches(sessions[i])) return sessions[i];
  }
  return undefined;
}

/** The unarchived session whose run started or ended most recently. */
function lastRunOf(sessions: readonly LifecycleSession[]): LifecycleSession | undefined {
  const runAt = (session: LifecycleSession) =>
    session.live?.startedAt ?? session.lastTurn?.at ?? session.createdAt;
  let last: LifecycleSession | undefined;
  for (const session of sessions) {
    if (session.archived) continue;
    if (last === undefined || runAt(session) >= runAt(last)) last = session;
  }
  return last;
}

function endedAs(
  session: LifecycleSession | undefined,
  end: LastTurn["end"],
): session is LifecycleSession {
  return session !== undefined && session.live === undefined && session.lastTurn?.end === end;
}

function openSession(session: LifecycleSession): LifecycleAction {
  return {
    label: `Open ${session.role.toLowerCase()}`,
    tone: "warn",
    destination: { kind: "slide-over", sessionId: session.id },
  };
}

function continueRun(
  label: "Retry" | "Resume" | `Retry ${DecomposerSlot}`,
  session: LifecycleSession,
  tone: LifecycleAction["tone"] = "primary",
): LifecycleAction {
  return {
    label,
    tone,
    destination: { kind: "immediate", effect: "continue-run", sessionId: session.id },
  };
}

function discardProposalsAction(rootId: string): LifecycleAction {
  return {
    label: "Discard",
    tone: "quiet",
    destination: { kind: "immediate", effect: "discard-proposals", issueId: rootId },
  };
}

function agentWait(
  stage: LifecycleWait["stage"],
  session: LifecycleSession,
  issueId: string,
  ask = effortAsk("attention", issueId, `${session.role} is waiting on you`),
): WaitCandidate {
  return { wait: { stage, kind: "answer", issueId, action: openSession(session) }, ask };
}

function nextStep(
  stage: LifecycleWait["stage"],
  issueId: string,
  action: LifecycleAction,
  ask?: EffortAsk,
): WaitCandidate {
  return { wait: { stage, kind: "step", issueId, action }, ...(ask ? { ask } : {}) };
}

function flagWait(
  stage: LifecycleWait["stage"],
  item: { id: string; needsAttention: boolean; attentionReason: string | null },
): WaitCandidate[] {
  if (!item.needsAttention) return [];
  const reason = item.attentionReason ?? undefined;
  return [
    {
      wait: { stage, kind: "flag", issueId: item.id, ...(reason ? { reason } : {}) },
      ask: effortAsk("attention", item.id, reason),
    },
  ];
}

/**
 * The shape gate: a proposal on `root` waits for Approve. The step's button
 * opens the gate, and its reason is the ask's label the strip shows while open.
 */
function shapeGateStep(root: Root): WaitCandidate {
  const ask = shapeGateAsk(root.id);
  const review: LifecycleAction = {
    label: ask.action,
    tone: "primary",
    destination: { kind: "shape-gate", issueId: root.id },
  };
  return {
    wait: { stage: "workRoot", kind: "step", issueId: root.id, action: review, reason: ask.label },
    ask,
  };
}

function planQueued(effort: Effort): boolean {
  return effort.planQueuedAt !== undefined && effort.stakeholder !== undefined;
}

function isMerged(ctx: LifecycleFacts, root: Root): boolean {
  return ctx.derived[root.id]?.merged === true;
}

function isWaitingOnKickOff(ctx: LifecycleFacts, root: Root): boolean {
  return (
    ctx.derived[root.id]?.hasRunnableStory === false &&
    storiesOf(ctx, root).some((story) => ctx.derived[story.id]?.storyStatus === "not-started")
  );
}

function workRootOwnedSessions(
  sessions: readonly LifecycleSession[],
  currentRoot: Root | undefined,
): LifecycleSession[] {
  return sessions.filter(
    (s) =>
      ownerOf(s) === "workRoot" && (s.channel !== "implementing" || s.issueId === currentRoot?.id),
  );
}

function openDecomposer(
  sessions: readonly LifecycleSession[],
  conversationId: string | undefined,
): LifecycleSession | undefined {
  if (conversationId === undefined) return undefined;
  return sessions.find(
    (s) => s.id === conversationId && !s.archived && s.outlineRole === "decomposer",
  );
}

function stoppedShaping(
  outcome: "failed" | "cancelled",
  session: LifecycleSession,
  retries: LifecycleAction[] = [continueRun("Retry", session)],
): ShapingStatus {
  return {
    ready: false,
    running: false,
    stopped: { outcome, session },
    retries,
    suppressesStageFailure: false,
  };
}

function shapingStatusFromSlots(
  slots: readonly RootShapeFacts["slots"][number][],
  sessions: readonly LifecycleSession[],
): ShapingStatus {
  const ready = slots.some((slot) => slot.ready);
  const running = slots.some(
    (slot) => openDecomposer(sessions, slot.conversationId)?.live !== undefined,
  );
  // A ready slot's proposal stands however its decomposer's last run ended.
  const unready = slots.flatMap((slot) => {
    const session = slot.ready ? undefined : openDecomposer(sessions, slot.conversationId);
    return session ? [{ slot: slot.slot, session }] : [];
  });
  const stopped = unready.filter(
    ({ session }) => endedAs(session, "failed") || endedAs(session, "cancelled"),
  );
  // With two proposals, each Retry names the slot whose decomposer it continues.
  // One Retry is the stage's emphasised action, and only once shaping has
  // stopped: a ready or running slot leaves every Retry quiet.
  const retries = stopped.map(({ slot, session }, index) =>
    continueRun(
      slots.length > 1 ? `Retry ${slot}` : "Retry",
      session,
      ready || running || index > 0 ? "quiet" : "primary",
    ),
  );
  if (ready || running) {
    return { ready, running, retries, suppressesStageFailure: true };
  }
  const last = lastRunOf(stopped.map(({ session }) => session));
  if (!last) return NO_SHAPING;
  const everyFailed = unready.every(({ session }) => endedAs(session, "failed"));
  return stoppedShaping(everyFailed ? "failed" : "cancelled", last, retries);
}

function shapingStatusFromFill(
  fillConversationId: string | undefined,
  sessions: readonly LifecycleSession[],
  workRootOwned: readonly LifecycleSession[],
): ShapingStatus {
  const fill = openDecomposer(sessions, fillConversationId);
  if (!fill) return NO_SHAPING;
  if (fill.live !== undefined) {
    return { ready: false, running: true, retries: [], suppressesStageFailure: false };
  }
  if (lastRunOf(workRootOwned) !== fill) return NO_SHAPING;
  if (endedAs(fill, "failed")) return stoppedShaping("failed", fill);
  if (endedAs(fill, "cancelled")) return stoppedShaping("cancelled", fill);
  return NO_SHAPING;
}

function shapingStatusOf(
  facts: LifecycleFacts,
  openRoot: Root | undefined,
  workRootOwned: readonly LifecycleSession[],
): ShapingStatus {
  if (!openRoot) return NO_SHAPING;
  const shape = facts.shapeOf(openRoot);
  if (shape.slots.length > 0) return shapingStatusFromSlots(shape.slots, facts.sessions);
  return shapingStatusFromFill(shape.fillConversationId, facts.sessions, workRootOwned);
}

function rootStateOf(
  ctx: LifecycleFacts,
  root: Root,
  coordinator: LifecycleSession | undefined,
  shaping: ShapingStatus,
): RootState {
  if (isMerged(ctx, root)) return "merged";
  if (shaping.ready) return "shape-ready";
  if (shaping.running) return "shaping";
  if (isWorkRootFinished(root, ctx.issues, ctx.derived)) return "finished";
  if (root.releasedAt === undefined) return "plan-not-final";
  if (root.workParkedAt !== undefined) return "parked";
  if (isWaitingOnKickOff(ctx, root)) return "waiting";
  if (coordinator) return endedAs(coordinator, "cancelled") ? "paused" : "implementing";
  return root.workQueuedAt !== undefined ? "queued" : "ready";
}

function isUnreleasedDecomposingRoot(root: Root, rootState: RootState | undefined): boolean {
  if (rootState === "plan-not-final") return true;
  return (rootState === "shaping" || rootState === "shape-ready") && root.releasedAt === undefined;
}

function decomposeReadiness(ctx: LifecycleFacts) {
  return effortChannelDecompose(ctx.effort, ctx.latestOutline, ctx.roots, ctx.issues, ctx.derived);
}

function decomposeReady(ctx: LifecycleFacts): boolean {
  return decomposeReadiness(ctx).ready;
}

function decomposerLive(ctx: LifecycleFacts): boolean {
  return ctx.sessions.some((s) => s.outlineRole === "decomposer" && s.live !== undefined);
}

function effortPhaseOf(ctx: Omit<Context, "phase">): EffortPhase {
  const { effort, openRoot } = ctx;
  if (openRoot) {
    if (effort.placementChain !== undefined) return "Placing";
    if (isUnreleasedDecomposingRoot(openRoot, ctx.rootState)) return "Decomposing";
    return ctx.derived[openRoot.id]?.behind === true ? "Behind" : "Working";
  }
  if (decomposerLive(ctx)) return "Decomposing";
  if (ctx.countedRoots.length > 0 && !decomposeReady(ctx)) return "Merged";
  if (effort.concludedAt !== undefined) return effort.outOfBand ? "OutOfBand" : "Outlined";
  const planner = newestOpen(ctx.sessions, (s) => s.channel === "planning");
  if (planner?.live) return "Planning";
  if (planQueued(effort)) return "PlanQueued";
  if (planner && !(endedAs(planner, "cancelled") && ctx.latestOutline === undefined)) {
    return "Planning";
  }
  return ctx.latestOutline !== undefined ? "Planning" : "Captured";
}

function contextOf(facts: LifecycleFacts): Context {
  const groups = partitionEffortWorkRoots(facts);
  const { countedRoots, openRoot, currentRoot, currentLanded } = groups;
  const archivedRoots = projectArchivedWorkRoots(
    groups.archivedRoots,
    groups.byId,
    facts.derived,
    facts.sourceHasLiveCoordinator,
  );
  const workRootOwned = workRootOwnedSessions(facts.sessions, currentRoot);
  const shaping = shapingStatusOf(facts, openRoot, workRootOwned);
  const coordinator =
    currentRoot &&
    newestOpen(facts.sessions, (s) => s.channel === "implementing" && s.issueId === currentRoot.id);
  const rootState =
    currentRoot &&
    rootStateOf(facts, currentRoot, coordinator, currentRoot === openRoot ? shaping : NO_SHAPING);
  const base = {
    ...facts,
    countedRoots,
    openRoot,
    currentRoot,
    currentLanded,
    supersededRoots: groups.superseded,
    history: groups.history,
    archivedRoots,
    workRootOwned,
    shaping,
    coordinator,
    rootState,
  };
  return { ...base, phase: effortPhaseOf(base) };
}

/** Page actions on the steps out of the Effort's phase or the root's state. */
function machineActions(ctx: Context, of: "effort" | "root"): LifecycleActionId[] {
  const ids =
    of === "effort"
      ? actionsOutOf(EFFORT_TRANSITIONS, ctx.phase)
      : ctx.rootState
        ? actionsOutOf(ROOT_TRANSITIONS, ctx.rootState)
        : [];
  const decompose = decomposeReadiness(ctx);
  return ids.filter((id) => {
    if (id === "decompose") return decompose.ready && decompose.first;
    if (id === "redecompose") return decompose.ready && !decompose.first;
    if (id === "pause") return ctx.coordinator?.live !== undefined;
    return true;
  });
}

function storiesOf(ctx: LifecycleFacts, root: Root | undefined): Story[] {
  return root ? ctx.stories.filter((story) => story.partOf === root.id && !story.archived) : [];
}

/** Retry after a failed run; Resume after a cancelled one, when `resumable`. */
function runEndingActions(
  last: LifecycleSession | undefined,
  resumable: (session: LifecycleSession) => boolean,
): { retry: LifecycleAction[]; resume: LifecycleAction[] } {
  return {
    retry: endedAs(last, "failed") ? [continueRun("Retry", last)] : [],
    resume: endedAs(last, "cancelled") && resumable(last) ? [continueRun("Resume", last)] : [],
  };
}

function outlineWaits(ctx: Context, owned: LifecycleSession[]): WaitCandidate[] {
  const { effort } = ctx;
  const candidates: WaitCandidate[] = [];
  const planner = newestOpen(owned, (s) => s.channel === "planning");
  const sinceConclude =
    effort.concludedAt === undefined || (planner?.createdAt ?? "") > effort.concludedAt;
  if (waitsOnHuman(planner) && sinceConclude) {
    candidates.push(agentWait("outline", planner, effort.id, effortAsk("planner", effort.id)));
  }
  const author = newestOpen(owned, (s) => s.channel === "mockups");
  if (ctx.mockupDraftOpen && waitsOnHuman(author)) {
    candidates.push(agentWait("outline", author, effort.id));
  }
  for (const review of ctx.reviews) {
    for (const submission of review.submissions) {
      const check = submission.outlineCheck;
      if (check?.status !== "waiting") continue;
      const session = owned.find((s) => s.id === check.conversationId);
      if (waitsOnHuman(session)) {
        candidates.push(agentWait("outline", session, effort.id, effortAsk("review", effort.id)));
      }
    }
  }
  const describer = newestOpen(owned, (s) => s.outlineRole === "describer");
  if (ctx.latestOutline === undefined && waitsOnHuman(describer)) {
    candidates.push(agentWait("outline", describer, effort.id));
  }
  return [...candidates, ...flagWait("outline", effort)];
}

function outlineStage(ctx: Context): StageFacts {
  const { effort, sessions } = ctx;
  const owned = sessions.filter((s) => ownerOf(s) === "outline");
  const last = lastRunOf(owned);
  const anyLive = owned.some((s) => s.live !== undefined);
  const planner = newestOpen(owned, (s) => s.channel === "planning");
  const ending = runEndingActions(last, () => true);
  const writeFromCode =
    ctx.latestOutline === undefined && ctx.countedRoots.length > 0 && !anyLive;
  const done = ctx.latestOutline !== undefined;
  const planningStarted = planQueued(effort) || owned.some((s) => s.channel === "planning");
  const disabled: LifecycleSettingsField[] = planner?.live
    ? ["Stakeholder", "Planner model"]
    : ["Planner model"];
  return {
    owned,
    ...(endedAs(last, "failed") ? { failed: last } : {}),
    candidates: outlineWaits(ctx, owned),
    running: anyLive || planQueued(effort),
    done,
    actions: [
      ...ending.retry,
      ...(machineActions(ctx, "effort").includes("plan") ? [ACTIONS.plan] : []),
      ...(writeFromCode ? [WRITE_OUTLINE_FROM_CODE] : []),
      ...ending.resume,
      ...(done ? refine(ctx) : []),
    ],
    ...(planningStarted && effort.concludedAt === undefined
      ? { settings: { dialog: "plan", disabled } }
      : {}),
  };
}

function refine(ctx: Context): LifecycleAction[] {
  const planner = ctx.sessions.filter((s) => s.channel === "planning").at(-1);
  if (!planner) return [];
  return [
    {
      label: "Refine",
      tone: "quiet",
      destination: { kind: "slide-over", sessionId: planner.id, focusComposer: true },
    },
  ];
}

function storyReviewWait(story: Story): WaitCandidate {
  return {
    wait: {
      stage: "workRoot",
      kind: "answer",
      issueId: story.id,
      action: { label: "Open Story", tone: "warn", destination: { kind: "story", issueId: story.id } },
    },
    ask: effortAsk("attention", story.id, "Story review is waiting on you"),
  };
}

/**
 * While a placement chain is stored its agents have no wait; the chain is
 * running. A proposal waiting for Approve is the shape gate's step, not the
 * idle decomposer's wait.
 */
function workRootAgentWaits(ctx: Context, owned: LifecycleSession[]): WaitCandidate[] {
  const { effort, openRoot, coordinator, rootState } = ctx;
  if (effort.placementChain !== undefined || !openRoot) return [];
  const candidates: WaitCandidate[] = [];
  const decomposer = newestOpen(owned, (s) => s.outlineRole === "decomposer" && waitsOnHuman(s));
  if (rootState === "plan-not-final" && !ctx.shaping.ready && decomposer) {
    candidates.push(agentWait("workRoot", decomposer, effort.id));
  }
  for (const story of storiesOf(ctx, openRoot)) {
    if (!story.merged && story.review === "awaiting-human") candidates.push(storyReviewWait(story));
  }
  if (rootState === "implementing" && waitsOnHuman(coordinator)) {
    candidates.push(agentWait("workRoot", coordinator, openRoot.id));
  }
  return candidates;
}

function workRootSteps(ctx: Context): WaitCandidate[] {
  const { effort, openRoot } = ctx;
  const steps = machineActions(ctx, "effort")
    .filter((id) => id === "decompose" || id === "redecompose")
    .map((id) => nextStep("workRoot", effort.id, ACTIONS[id], effortAsk("work", effort.id)));
  if (!openRoot) return steps;
  if (ctx.shaping.ready) steps.unshift(shapeGateStep(openRoot));
  if (ctx.phase === "Behind" && !ctx.shaping.stopped) {
    steps.push(nextStep("workRoot", openRoot.id, ACTIONS.update, effortAsk("work", openRoot.id)));
  }
  if (ctx.rootState === "ready" && !ctx.shaping.stopped) {
    steps.push(nextStep("workRoot", openRoot.id, ACTIONS.queue, effortAsk("gate", openRoot.id)));
  }
  return steps;
}

/** The open root, then each of its unmerged Stories and their open Tasks, in tree order. */
function workRootFlags(ctx: Context): WaitCandidate[] {
  if (!ctx.openRoot) return [];
  const flags = flagWait("workRoot", ctx.openRoot);
  for (const story of storiesOf(ctx, ctx.openRoot)) {
    if (story.merged) continue;
    flags.push(...flagWait("workRoot", story));
    if (!storyIsOpen(story)) continue;
    for (const task of ctx.tasksByStory.get(story.id)!) {
      if (!task.archived) flags.push(...flagWait("workRoot", task));
    }
  }
  return flags;
}

/** Decompose settings until the minted root's plan is final; Update settings while a chain runs. */
function workRootSettings(ctx: Context): LifecycleStage["settings"] {
  if (ctx.effort.placementChain !== undefined) return { dialog: "update", disabled: [] };
  const decomposing =
    (ctx.openRoot !== undefined && isUnreleasedDecomposingRoot(ctx.openRoot, ctx.rootState)) ||
    (ctx.openRoot === undefined && decomposerLive(ctx));
  if (!decomposing) return undefined;
  return { dialog: "decompose", disabled: ctx.openRoot ? ["Target branch", "Merge policy"] : [] };
}

/** Open pull request before a PR exists, else the Story page's merge button or the Story itself. */
function landAction(ctx: Context, story: Story): LifecycleAction {
  if (!story.prUrl) {
    return {
      label: "Open pull request",
      tone: "primary",
      destination: { kind: "immediate", effect: "open-pull-request", issueId: story.id },
    };
  }
  const merge = ctx.storyMerge(story);
  if (merge === undefined) {
    return { label: "Open Story", tone: "primary", destination: { kind: "story", issueId: story.id } };
  }
  return {
    label: merge === "auto" ? "Enable auto-merge" : "Merge",
    tone: "primary",
    destination: { kind: "immediate", effect: "merge-story", issueId: story.id },
  };
}

/**
 * Reviews of the current root's Stories whose standards assessment is ready,
 * then the current root's Stories that need a human merge and are ready to land.
 */
function reviewAndLandSteps(ctx: Context): WaitCandidate[] {
  const unmerged = new Set(
    storiesOf(ctx, ctx.currentRoot)
      .filter((story) => !story.merged)
      .map((story) => story.id),
  );
  const candidates: WaitCandidate[] = [];
  for (const review of ctx.reviews) {
    if (!unmerged.has(review.story)) continue;
    if (!review.submissions.some((submission) => submission.standards?.status === "ready")) {
      continue;
    }
    const open: LifecycleAction = {
      label: "Open review",
      tone: "primary",
      destination: { kind: "review", issueId: review.story },
    };
    candidates.push(nextStep("workRoot", review.id, open, effortAsk("review", review.id)));
  }
  // A Story ready to land is a next step, not an ask.
  for (const story of storiesOf(ctx, ctx.currentRoot)) {
    if (!isHumanLandMergePolicy(ctx.derived[story.id]?.mergePolicy)) continue;
    if (story.merged || !isReadyToLandStory(story, ctx.derived[story.id], ctx.issues)) continue;
    candidates.push(nextStep("workRoot", story.id, landAction(ctx, story)));
  }
  return candidates;
}

function startStorySteps(ctx: Context): WaitCandidate[] {
  // A Story awaiting start is a next step, not an ask.
  const candidates: WaitCandidate[] = [];
  for (const story of storiesOf(ctx, ctx.currentRoot)) {
    if (!ctx.derived[story.id]?.awaitingStart) continue;
    const start: LifecycleAction = {
      label: "Start",
      tone: "primary",
      destination: { kind: "immediate", effect: "start-story", issueId: story.id },
    };
    candidates.push(nextStep("workRoot", story.id, start));
  }
  return candidates;
}

function workRootStageFailed(
  shaping: ShapingStatus,
  last: LifecycleSession | undefined,
): LifecycleSession | undefined {
  if (shaping.suppressesStageFailure) return undefined;
  if (shaping.stopped !== undefined) {
    return shaping.stopped.outcome === "failed" ? shaping.stopped.session : undefined;
  }
  return endedAs(last, "failed") ? last : undefined;
}

function workRootStageActions(
  ctx: Context,
  last: LifecycleSession | undefined,
  allArchived: boolean,
): LifecycleAction[] {
  const { openRoot, shaping } = ctx;
  if (shaping.stopped && openRoot) {
    return [...shaping.retries, discardProposalsAction(openRoot.id)];
  }
  if (shaping.suppressesStageFailure) return shaping.retries;
  const ending = runEndingActions(last, (s) => s.outlineRole === "decomposer");
  return [...ending.retry, ...ending.resume, ...(allArchived ? refine(ctx) : [])];
}

function workRootStage(ctx: Context): StageFacts {
  const { effort, rootState, shaping } = ctx;
  const owned = ctx.workRootOwned;
  const last = lastRunOf(owned);
  const failed = workRootStageFailed(shaping, last);
  const allArchived = ctx.roots.length > 0 && ctx.countedRoots.length === 0;
  const actions = workRootStageActions(ctx, last, allArchived);
  const settings = workRootSettings(ctx);
  let emptyReason: string | undefined;
  if (allArchived) emptyReason = "All work roots archived";
  else if (rootState === "finished") emptyReason = "Awaiting merge";
  return {
    owned,
    ...(failed ? { failed } : {}),
    candidates: [
      ...workRootAgentWaits(ctx, owned),
      ...workRootSteps(ctx),
      ...reviewAndLandSteps(ctx),
      ...startStorySteps(ctx),
      ...workRootFlags(ctx),
    ],
    running:
      owned.some((s) => s.live !== undefined) ||
      effort.placementChain !== undefined ||
      rootState === "queued",
    paused:
      rootState === "paused" ||
      rootState === "parked" ||
      shaping.stopped?.outcome === "cancelled",
    done: ctx.countedRoots.length > 0 && ctx.countedRoots.every((root) => isMerged(ctx, root)),
    ...(effort.outOfBand ? { skipped: "Out of band" } : {}),
    ...(emptyReason ? { emptyReason } : {}),
    actions,
    ...(settings ? { settings } : {}),
  };
}

function ideaStage(ctx: Context): StageFacts {
  return {
    owned: [],
    candidates: [],
    running: false,
    done: ctx.hasIdea,
    ...(!ctx.hasIdea && ctx.roots.length > 0 ? { skipped: "Created from a PR link" } : {}),
    actions: [],
  };
}

function stageReason(state: StageState, facts: StageFacts) {
  if (state === "failed") return facts.failed?.lastTurn?.reason;
  if (state === "skipped") return facts.skipped;
  if (state === "empty") return facts.emptyReason;
  return undefined;
}

function stageOf(stage: StageId, facts: StageFacts): LifecycleStage {
  const holds: Record<StageState, boolean> = {
    failed: facts.failed !== undefined,
    waiting: facts.candidates.length > 0,
    running: facts.running,
    paused: facts.paused === true,
    done: facts.done,
    skipped: facts.skipped !== undefined,
    empty: true,
  };
  const state = STAGE_STATES.find((candidate) => holds[candidate])!;
  const reason = stageReason(state, facts);
  const newestLive = newestLiveRun(facts.owned);
  return {
    stage,
    state,
    ...(reason ? { reason } : {}),
    actions: facts.actions,
    ...(facts.settings ? { settings: facts.settings } : {}),
    sessions: facts.owned.map((s) => ({ conversationId: s.id, role: s.role, archived: s.archived })),
    ...(newestLive ? { running: { role: newestLive.role, ...newestLive.live } } : {}),
  };
}

type LiveSession = LifecycleSession & { live: NonNullable<LifecycleSession["live"]> };

/** The owned live run that started most recently. */
function newestLiveRun(owned: readonly LifecycleSession[]): LiveSession | undefined {
  return owned
    .filter((session): session is LiveSession => session.live !== undefined)
    .reduce<LiveSession | undefined>(
      (newest, session) =>
        newest === undefined || session.live.startedAt >= newest.live.startedAt ? session : newest,
      undefined,
    );
}

function rootOf(ctx: Context): EffortLifecycle["root"] {
  const { currentRoot, currentLanded, openRoot, rootState } = ctx;
  if (!currentRoot || !rootState) return undefined;
  const reshaped = openRoot
    ? finishedOpenStories(ctx.issues, openRoot.id).map(({ id, title }) => ({ id, title }))
    : [];
  const derivable = reshaped.length > 0;
  return {
    id: currentRoot.id,
    state: rootState,
    behind: ctx.derived[currentRoot.id]?.behind === true,
    ...(rootState === "merged" && currentLanded ? { landed: currentLanded } : {}),
    ...(currentRoot.source !== undefined ? { source: currentRoot.source } : {}),
    ...(currentRoot.leftOut !== undefined ? { leftOut: currentRoot.leftOut } : {}),
    ...(derivable ? { reshaped } : {}),
    actions: [
      ...machineActions(ctx, "root").map((id) => ACTIONS[id]),
      ...(ctx.phase === "Behind"
        ? machineActions(ctx, "effort").map((id) => ACTIONS[id])
        : []),
      ...(derivable ? [ACTIONS.derive] : []),
    ],
  };
}

/** An archived Effort shows where it stopped and offers nothing to press. */
function withoutActions(lifecycle: EffortLifecycle): EffortLifecycle {
  return {
    ...lifecycle,
    stages: lifecycle.stages.map(({ settings: _settings, ...stage }) => ({ ...stage, actions: [] })),
    ...(lifecycle.root ? { root: { ...lifecycle.root, actions: [] } } : {}),
    waits: lifecycle.waits.map(({ action: _action, ...wait }) => wait),
  };
}

/**
 * Sessions a stage owns, and whether the root it is showing has merged.
 * Coordinator rows are the open root's; a merged current root has none.
 */
export function ownedStageSessions(
  facts: LifecycleFacts,
  stage: "outline" | "workRoot",
): { sessions: LifecycleSession[]; rootMerged: boolean } {
  const ctx = contextOf(facts);
  const owned = (stage === "outline" ? outlineStage(ctx) : workRootStage(ctx)).owned;
  return { sessions: owned, rootMerged: ctx.rootState === "merged" };
}

/** The Effort's stages, its open root and landed history, its waits, asks, and activity. */
export function deriveEffortLifecycle(facts: LifecycleFacts): EffortLifecycle {
  const ctx = contextOf(facts);
  const parts: Record<StageId, StageFacts> = {
    idea: ideaStage(ctx),
    outline: outlineStage(ctx),
    workRoot: workRootStage(ctx),
  };
  const stages = STAGE_IDS.map((stage) => stageOf(stage, parts[stage]));
  const candidates = Object.values(parts).flatMap((part) => part.candidates);
  const asks = EFFORT_ASK_KINDS.flatMap((kind) =>
    candidates.flatMap((candidate) => (candidate.ask?.kind === kind ? [candidate.ask] : [])),
  );
  const root = rootOf(ctx);
  const lifecycle: EffortLifecycle = {
    stages,
    ...(root ? { root } : {}),
    superseded: ctx.supersededRoots,
    history: ctx.history,
    archived: ctx.archivedRoots,
    waits: Object.values(parts).flatMap((part) => part.candidates.slice(0, 1).map((c) => c.wait)),
    asks,
    activity: asks.length > 0 ? "needsYou" : stages.some((s) => s.state === "running") ? "running" : "idle",
    merged:
      ctx.countedRoots.length > 0 && ctx.countedRoots.every((other) => isMerged(ctx, other)),
  };
  return facts.effort.archived ? withoutActions(lifecycle) : lifecycle;
}
