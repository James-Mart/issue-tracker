import {
  formatZodError,
  parseIssue,
  unchangedOutlineCheckBodySchema,
  type CommitSyncCheck,
  type CommitSyncCheckFailure,
  type ConversationMeta,
  type Issue,
  type OutlineSessionRole,
  type UnchangedOutlineCheckBody,
} from "../schemas.js";
import { appendCommentLogRecords, buildStoredComment } from "./comment-append.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { readConversationMeta, type BusyLookup } from "./conversations.js";
import { latestOutlineVersion } from "./effort-outline.js";
import { createEffortPlacementSession } from "./effort-placement-session.js";
import { assertEmptyRequestBody } from "./empty-request-body.js";
import { IssueError } from "./errors.js";
import {
  assertWritesKeepIntegrity,
  commitIssueBatch,
  readAll,
  readStoryOrThrow,
  serialize,
} from "./issues.js";
import {
  nextQueuedCommitSyncCheck,
  startableQueuedCommitSyncChecks,
} from "./outline-check-queue.js";
import {
  OUTLINE_CHECK_NO_VERDICT_ERROR,
  resumeOrStartEffortOutlineCheckSession,
  runOutcomeFailureReason,
  startRecordedSession,
  type RunOutcome,
} from "./outline-check-session.js";
import {
  discardStoryOwnedPendingDraftIfPresent,
  removePendingDraftForNotNow,
  saveOutlineDraftVersion,
} from "./outline-draft.js";
import {
  describeOutlineDraftOwner,
  isOutlineDraftOwnedByStory,
  readOutlineDraft,
} from "./outline-draft-store.js";
import { busyInAnyProcess } from "./source-supersession.js";

type Story = Extract<Issue, { kind: "story" }>;

const launchingStories = new Map<string, Promise<void>>();

/** Parse and validate `story` with an updated `commitSyncCheck` record. */
export function buildStoryWithCommitSyncCheck(
  story: Story,
  commitSyncCheck: CommitSyncCheck,
  updatedAt = new Date().toISOString(),
): Story {
  const parsed = parseIssue({
    ...story,
    commitSyncCheck,
    updatedAt,
  });
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  if (parsed.issue.kind !== "story") {
    throw new IssueError("validation", `issue "${story.id}" is not a story`);
  }
  return parsed.issue;
}

/**
 * Atomically read and update `story.commitSyncCheck`. `patch` also sees every
 * stored issue. Returning `undefined` from `patch` leaves the record
 * untouched; `afterCommit` runs under the same store lock after the Story
 * write succeeds.
 */
function patchCommitSyncCheck(
  storyId: string,
  patch: (current: CommitSyncCheck, issues: readonly Issue[]) => CommitSyncCheck | undefined,
  afterCommit?: (next: CommitSyncCheck) => void,
): Promise<CommitSyncCheck | undefined> {
  return serialize(() => {
    const { issues } = readAll();
    const story = issues.find(
      (issue): issue is Story => issue.id === storyId && issue.kind === "story",
    );
    if (!story) {
      throw new IssueError("not_found", `story "${storyId}" does not exist`);
    }
    if (!story.commitSyncCheck) {
      throw new IssueError(
        "validation",
        `story "${storyId}" has no commit-sync outline check`,
      );
    }
    const next = patch(story.commitSyncCheck, issues);
    if (!next) return undefined;
    const updated = buildStoryWithCommitSyncCheck(story, next);
    assertWritesKeepIntegrity([{ issue: updated }], issues);
    commitIssueBatch([{ issue: updated }], []);
    afterCommit?.(next);
    return next;
  });
}

function markCommitSyncCheckFailed(
  storyId: string,
  phase: CommitSyncCheckFailure["phase"],
  reason: string,
  options?: {
    allowedStatuses?: readonly CommitSyncCheck["status"][];
    /** When provided, only mark failed if `current.conversationId` matches (`null` matches absent). */
    matchConversationId?: string | null;
  },
): Promise<CommitSyncCheck | undefined> {
  const allowed = options?.allowedStatuses ?? ["checking"];
  return patchCommitSyncCheck(storyId, (current) => {
    if (!allowed.includes(current.status)) return undefined;
    if (
      options?.matchConversationId !== undefined &&
      (current.conversationId ?? null) !== options.matchConversationId
    ) {
      return undefined;
    }
    return {
      ...current,
      status: "failed",
      failure: { phase, reason },
    };
  });
}

function conversationHasLiveOrStartingRun(
  conversationId: string | undefined,
  busy: BusyLookup,
): boolean {
  return conversationId !== undefined && busy.isBusy(conversationId);
}

/**
 * A `checking` record, or a `reconciling` record with no reconciler, whose
 * check conversation has no live or starting run.
 */
function awaitsLaunch(check: CommitSyncCheck, busy: BusyLookup): boolean {
  const launchable =
    check.status === "checking" ||
    (check.status === "reconciling" && check.reconcilerConversationId === undefined);
  return launchable && !conversationHasLiveOrStartingRun(check.conversationId, busy);
}

/**
 * Stories whose `commitSyncCheck` awaits a launch: a check session for
 * `checking`, the reconciler for `reconciling` without one, and on each
 * Effort that is no longer busy, the `queued` check with the oldest
 * `queuedAt`.
 */
export function pendingCommitSyncChecks(
  issues: readonly Issue[],
  sessions: BusyLookup,
): Story[] {
  const busy = busyInAnyProcess(sessions);
  const awaiting = issues
    .filter(
      (issue): issue is Story =>
        issue.kind === "story" &&
        issue.commitSyncCheck !== undefined &&
        awaitsLaunch(issue.commitSyncCheck, busy),
    )
    .sort(
      (a, b) =>
        a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id),
    );
  return [...awaiting, ...startableQueuedCommitSyncChecks(issues, busy)].filter(
    (story) => !launchingStories.has(story.id),
  );
}

/**
 * Move a queued check to `checking` while it is still the one its Effort
 * starts next, then open its Outline check session as a fresh check would.
 */
async function startQueuedCheck(
  storyId: string,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const busy = busyInAnyProcess(sessions);
  const started = await patchCommitSyncCheck(storyId, (current, issues) => {
    if (current.status !== "queued") return undefined;
    if (nextQueuedCommitSyncCheck(current.outline, issues, busy)?.id !== storyId) {
      return undefined;
    }
    const { queuedAt: _started, ...base } = current;
    return { ...base, status: "checking" };
  });
  if (started) await launchCheckSession(storyId, started, sessions);
}

async function runPendingLaunch(
  storyId: string,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const story = readAll().issues.find(
    (issue): issue is Story => issue.id === storyId && issue.kind === "story",
  );
  const check = story?.commitSyncCheck;
  if (!story || !check) return;
  if (check.status === "queued") {
    await startQueuedCheck(storyId, sessions);
    return;
  }
  if (!awaitsLaunch(check, busyInAnyProcess(sessions))) return;
  if (check.status === "checking") {
    await launchCheckSession(storyId, check, sessions);
  } else {
    await launchReconciler(story, check, sessions);
  }
}

async function launchCheckSession(
  storyId: string,
  check: CommitSyncCheck,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const expectedConversationId = check.conversationId;
  let recordedConversationId = expectedConversationId;
  try {
    await resumeOrStartEffortOutlineCheckSession({
      effortId: check.outline,
      conversationId: expectedConversationId,
      session: {
        kind: "commit-sync",
        storyId,
        commits: check.commits,
        taskIds: check.taskIds,
      },
      exclude: { storyId },
      pendingDraftMessage: `outline "${check.outline}" already has a pending draft`,
      recordConversation: async (conversationId) => {
        const updated = await patchCommitSyncCheck(storyId, (current) => {
          if (
            current.status !== "checking" ||
            current.conversationId !== expectedConversationId
          ) {
            return undefined;
          }
          return { ...current, conversationId };
        });
        if (!updated) {
          throw new IssueError(
            "conflict",
            "commit-sync outline check changed while starting",
          );
        }
        recordedConversationId = conversationId;
      },
      sessions,
    });
  } catch (err) {
    // Synced Tasks and the checking record are already committed; start
    // failures are recorded on the Story so the launcher does not retry them.
    await markCommitSyncCheckFailed(
      storyId,
      "check",
      failureReason(err, "outline check failed to start"),
      { matchConversationId: recordedConversationId ?? null },
    );
  }
}

/**
 * `failure.reason` is non-empty by schema, so an empty error message falls
 * back to `fallback` rather than failing persistence.
 */
function failureReason(err: unknown, fallback: string): string {
  return (err instanceof Error ? err.message : String(err)).trim() || fallback;
}

/**
 * Start `issue-tracker-reconciler` on the Effort's decomposition channel for
 * the whole of the Story's work root at the version Yes published, naming the
 * synced Tasks for it to stamp. The conversation is recorded on the check
 * before its run starts. A start failure moves the record to `failed`.
 */
async function launchReconciler(
  story: Story,
  check: CommitSyncCheck,
  sessions: ConversationMessageSessions,
): Promise<void> {
  try {
    if (check.version === undefined) {
      throw new IssueError(
        "validation",
        `commit-sync outline check on story "${story.id}" is reconciling with no version`,
      );
    }
    const created = await createEffortPlacementSession(
      check.outline,
      {
        role: "reconciler",
        version: check.version,
        rootId: story.partOf,
        taskIds: check.taskIds,
      },
      sessions,
    );
    await startRecordedSession(
      created,
      async (reconcilerConversationId) => {
        const updated = await patchCommitSyncCheck(story.id, (current) =>
          current.status === "reconciling" && current.reconcilerConversationId === undefined
            ? { ...current, reconcilerConversationId }
            : undefined,
        );
        if (!updated) {
          throw new IssueError(
            "conflict",
            "commit-sync outline check changed while the reconciler was starting",
          );
        }
      },
      sessions,
    );
  } catch (err) {
    await markCommitSyncCheckFailed(
      story.id,
      "reconcile",
      failureReason(err, "reconciler failed to start"),
      { allowedStatuses: ["reconciling"] },
    );
  }
}

function launchPending(
  storyId: string,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const inFlight = launchingStories.get(storyId);
  if (inFlight) return inFlight;

  const task = runPendingLaunch(storyId, sessions);
  launchingStories.set(storyId, task);
  return task.finally(() => {
    if (launchingStories.get(storyId) === task) {
      launchingStories.delete(storyId);
    }
  });
}

/**
 * Launch or resume an Outline check session on the Effort's decomposition
 * channel for a Story whose `commitSyncCheck` is in `checking`. Leaves a live
 * or starting run alone; resumes an idle, unarchived recorded conversation;
 * otherwise opens a new check session. If launching fails, moves the record to
 * `failed` with that reason.
 */
export async function launchCommitSyncCheck(
  storyId: string,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const story = readStoryOrThrow(storyId);
  const check = story.commitSyncCheck;
  if (!check) {
    throw new IssueError(
      "validation",
      `story "${storyId}" has no commit-sync outline check`,
    );
  }
  if (check.status === "settled" || check.status === "failed") {
    return;
  }
  if (check.status !== "checking") {
    throw new IssueError(
      "validation",
      `commit-sync outline check on story "${storyId}" is ${check.status}; launch needs checking`,
    );
  }
  await launchPending(storyId, sessions);
}

/**
 * Start the reconciler for a Story whose check is `reconciling` without one,
 * when its check conversation has no live or starting run. A live check run
 * leaves the start to that run's end.
 */
async function launchCommitSyncReconciler(
  storyId: string,
  sessions: ConversationMessageSessions,
): Promise<void> {
  if (readStoryOrThrow(storyId).commitSyncCheck?.status !== "reconciling") return;
  await launchPending(storyId, sessions);
}

/** Launch what each pending Story's check awaits: its check session or its reconciler. */
export async function drainCommitSyncChecks(
  stories: readonly Story[],
  sessions: ConversationMessageSessions,
): Promise<void> {
  for (const story of stories) {
    await launchPending(story.id, sessions);
  }
}

/** Concise summary comment appended to the Story when a commit-sync check settles. */
export function formatCommitSyncCheckSummaryComment(check: CommitSyncCheck): string {
  const commits = check.commits.map((sha) => `\`${sha}\``).join(", ");
  const version = check.version !== undefined ? `v${check.version}` : "unknown";
  const descriptionUpdated = check.descriptionUpdated ? "yes" : "no";
  return (
    `Outline check settled: verdict \`${check.verdict}\` at outline \`${check.outline}\` ${version}. ` +
    `Commits checked: ${commits}. ` +
    `Story description updated: ${descriptionUpdated}.`
  );
}

/** Body for `POST /api/issues/:storyId/outline-check/unchanged`. */
function parseUnchangedOutlineCheckBody(body: unknown): UnchangedOutlineCheckBody {
  const parsed = unchangedOutlineCheckBodySchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError(
      "validation",
      formatZodError(parsed.error, "invalid outline-check body"),
    );
  }
  return parsed.data;
}

/** The Story's commit-sync check, refused unless its status is one of `allowed`. */
function requireCheckForAction(
  storyId: string,
  action: string,
  allowed: readonly CommitSyncCheck["status"][],
): CommitSyncCheck {
  const check = readStoryOrThrow(storyId).commitSyncCheck;
  if (!check) {
    throw new IssueError(
      "validation",
      `story "${storyId}" has no commit-sync outline check`,
    );
  }
  if (!allowed.includes(check.status)) {
    throw new IssueError(
      "validation",
      `commit-sync outline check on story "${storyId}" is ${check.status}; "${action}" needs ${allowed.join(" or ")}`,
    );
  }
  return check;
}

/** Refuse unless the outline's pending draft is the one this Story's check opened. */
function requireStoryOwnedDraft(storyId: string, outlineId: string): void {
  const draft = readOutlineDraft(outlineId);
  if (draft === undefined) {
    throw new IssueError("validation", `outline "${outlineId}" has no pending draft`);
  }
  if (!isOutlineDraftOwnedByStory(draft, storyId)) {
    throw new IssueError(
      "validation",
      `outline "${outlineId}" draft is owned by ${describeOutlineDraftOwner(draft)}, not story "${storyId}"`,
    );
  }
}

/**
 * Write `next` over `check` when the stored status has not moved since it
 * was read. `afterCommit` runs under the same store lock.
 */
async function transitionCommitSyncCheck(
  storyId: string,
  check: CommitSyncCheck,
  next: CommitSyncCheck,
  afterCommit?: (committed: CommitSyncCheck) => void,
): Promise<CommitSyncCheck> {
  const updated = await patchCommitSyncCheck(
    storyId,
    (current) => (current.status === check.status ? next : undefined),
    afterCommit,
  );
  if (!updated) {
    throw new IssueError(
      "conflict",
      "commit-sync outline check changed while the action was recorded",
    );
  }
  return updated;
}

/** Settle the check as `next` and add the summary comment on the Story. */
function settleCommitSyncCheck(
  storyId: string,
  check: CommitSyncCheck,
  next: CommitSyncCheck,
): Promise<CommitSyncCheck> {
  return transitionCommitSyncCheck(storyId, check, next, (committed) => {
    const comment = buildStoredComment(storyId, {
      role: "outline-check",
      body: formatCommitSyncCheckSummaryComment(committed),
    });
    appendCommentLogRecords(storyId, [comment]);
  });
}

/**
 * Record an `unchanged` verdict on a Story's commit-sync outline check,
 * settling it at the Effort's latest outline version and adding a concise
 * summary comment on the Story. `descriptionUpdated` records that the agent
 * rewrote the Story description before this verdict; the outline version
 * stays the latest saved one.
 */
async function recordCommitSyncOutlineCheckUnchanged(
  storyId: string,
  options: UnchangedOutlineCheckBody = {},
): Promise<CommitSyncCheck> {
  const check = requireCheckForAction(storyId, "unchanged", ["checking"]);
  if (readOutlineDraft(check.outline) !== undefined) {
    throw new IssueError(
      "validation",
      `outline "${check.outline}" has a pending draft — approve or discard it first`,
    );
  }
  const { failure: _cleared, descriptionUpdated: _prior, ...base } = check;
  return settleCommitSyncCheck(storyId, check, {
    ...base,
    status: "settled",
    version: latestOutlineVersion(check.outline),
    verdict: "unchanged",
    ...options,
  });
}

/**
 * Record that this Story's check has written the pending draft: `checking` or
 * `waiting` moves to `waiting`, where the check asks the human the outline
 * gate.
 */
async function recordCommitSyncOutlineCheckProposed(
  storyId: string,
): Promise<CommitSyncCheck> {
  const check = requireCheckForAction(storyId, "proposed", ["checking", "waiting"]);
  requireStoryOwnedDraft(storyId, check.outline);
  return transitionCommitSyncCheck(storyId, check, { ...check, status: "waiting" });
}

/**
 * Answer the outline gate with Not now: discard this Story's pending draft and
 * settle at the latest outline version with `verdict: "not-now"`. The outline
 * and every Story description stay as they are.
 */
export async function recordCommitSyncOutlineCheckNotNow(
  storyId: string,
): Promise<CommitSyncCheck> {
  const check = requireCheckForAction(storyId, "not-now", ["waiting"]);
  requireStoryOwnedDraft(storyId, check.outline);
  await removePendingDraftForNotNow(check.outline);
  return settleCommitSyncCheck(storyId, check, {
    ...check,
    status: "settled",
    version: latestOutlineVersion(check.outline),
    verdict: "not-now",
  });
}

async function finishAfterOptionalLaunch(
  storyId: string,
  transitioned: CommitSyncCheck,
  sessions: ConversationMessageSessions | undefined,
  launch: (storyId: string, sessions: ConversationMessageSessions) => Promise<void>,
): Promise<CommitSyncCheck> {
  if (!sessions) return transitioned;
  await launch(storyId, sessions);
  const current = readStoryOrThrow(storyId).commitSyncCheck;
  if (!current) {
    throw new IssueError(
      "conflict",
      `commit-sync outline check on story "${storyId}" disappeared while launching`,
    );
  }
  return current;
}

/**
 * Answer the outline gate with Yes: publish this Story's pending draft as the
 * outline's next version and move `waiting` to `reconciling` at that version.
 * The reconciler starts once the check conversation has no live run: here
 * when `sessions` is given and that session is idle, otherwise at the check
 * run's end or the launcher's pass. The record settles with `verdict: "yes"`
 * when the reconciler's run ends finished.
 */
export async function recordCommitSyncOutlineCheckYes(
  storyId: string,
  sessions?: ConversationMessageSessions,
): Promise<CommitSyncCheck> {
  const check = requireCheckForAction(storyId, "yes", ["waiting"]);
  requireStoryOwnedDraft(storyId, check.outline);
  const version = await saveOutlineDraftVersion(check.outline);
  const reconciling = await transitionCommitSyncCheck(storyId, check, {
    ...check,
    status: "reconciling",
    version,
  });
  return finishAfterOptionalLaunch(storyId, reconciling, sessions, launchCommitSyncReconciler);
}

function planCommitSyncCheckRetry(
  storyId: string,
  check: CommitSyncCheck,
): {
  next: CommitSyncCheck;
  launch: (storyId: string, sessions: ConversationMessageSessions) => Promise<void>;
} {
  if (!check.failure) {
    throw new IssueError(
      "validation",
      `commit-sync outline check on story "${storyId}" has no recorded failure`,
    );
  }
  switch (check.failure.phase) {
    case "check": {
      const { failure: _cleared, ...base } = check;
      return {
        next: { ...base, status: "checking" },
        launch: launchCommitSyncCheck,
      };
    }
    case "reconcile": {
      if (check.version === undefined) {
        throw new IssueError(
          "validation",
          `commit-sync outline check on story "${storyId}" has no version to reconcile`,
        );
      }
      const {
        failure: _cleared,
        reconcilerConversationId: _priorReconciler,
        ...base
      } = check;
      return {
        next: { ...base, status: "reconciling" },
        launch: launchCommitSyncReconciler,
      };
    }
    default: {
      const phase: never = check.failure.phase;
      throw new IssueError(
        "validation",
        `commit-sync outline check on story "${storyId}" has unknown failure phase "${String(phase)}"`,
      );
    }
  }
}

/**
 * Retry a failed commit-sync outline check by clearing `failure` and returning
 * the record to the failed phase: `checking` (resuming the recorded check
 * conversation or opening a new session when archived) or `reconciling`
 * (restarting the reconciler at the recorded version). When `sessions` is
 * given, starts the phase right away; otherwise the launcher's pass starts it.
 */
export async function recordCommitSyncOutlineCheckRetry(
  storyId: string,
  sessions?: ConversationMessageSessions,
): Promise<CommitSyncCheck> {
  const check = requireCheckForAction(storyId, "retry", ["failed"]);
  const { next, launch } = planCommitSyncCheckRetry(storyId, check);
  const retried = await transitionCommitSyncCheck(storyId, check, next);
  return finishAfterOptionalLaunch(storyId, retried, sessions, launch);
}

/**
 * Dismiss a failed commit-sync outline check: discard any pending outline
 * draft owned by this Story, clear `failure`, and settle with
 * `verdict: "dismissed"` without changing the outline. Settles at the recorded
 * version when present (a failed reconcile after Yes), otherwise at the
 * Effort's latest outline version per SPEC.
 */
export async function recordCommitSyncOutlineCheckDismiss(
  storyId: string,
): Promise<CommitSyncCheck> {
  const check = requireCheckForAction(storyId, "dismiss", ["failed"]);
  await discardStoryOwnedPendingDraftIfPresent(
    check.outline,
    storyId,
    () => readStoryOrThrow(storyId).commitSyncCheck?.status === "failed",
  );
  const { failure: _cleared, ...base } = check;
  return settleCommitSyncCheck(storyId, check, {
    ...base,
    status: "settled",
    // Reconcile failures already carry the published version; check failures settle at the current outline version.
    version: check.version ?? latestOutlineVersion(check.outline),
    verdict: "dismissed",
  });
}

const BODYLESS_ACTIONS: Record<
  "proposed" | "yes" | "not-now" | "retry" | "dismiss",
  (storyId: string, sessions?: ConversationMessageSessions) => Promise<CommitSyncCheck>
> = {
  proposed: recordCommitSyncOutlineCheckProposed,
  yes: recordCommitSyncOutlineCheckYes,
  "not-now": recordCommitSyncOutlineCheckNotNow,
  retry: recordCommitSyncOutlineCheckRetry,
  dismiss: recordCommitSyncOutlineCheckDismiss,
};

function isBodylessAction(action: string): action is keyof typeof BODYLESS_ACTIONS {
  return Object.hasOwn(BODYLESS_ACTIONS, action);
}

/**
 * `POST /api/issues/:storyId/outline-check/:action`. `unchanged` takes an
 * optional `{ descriptionUpdated: true }`; the other actions take an empty
 * body. `sessions` lets `yes` and `retry` launch the next run right away.
 */
export async function recordCommitSyncOutlineCheckAction(
  storyId: string,
  action: string,
  body: unknown,
  sessions?: ConversationMessageSessions,
): Promise<CommitSyncCheck> {
  if (action === "unchanged") {
    return recordCommitSyncOutlineCheckUnchanged(storyId, parseUnchangedOutlineCheckBody(body));
  }
  if (isBodylessAction(action)) {
    assertEmptyRequestBody(body, "invalid outline-check body");
    return BODYLESS_ACTIONS[action](storyId, sessions);
  }
  throw new IssueError("validation", `unknown outline-check action "${action}"`);
}

type CommitSyncCheckRun = {
  story: Story;
  check: CommitSyncCheck;
  /** The check session's run, or the reconciler's that Yes started. */
  phase: CommitSyncCheckFailure["phase"];
};

/** Outline session roles a commit-sync check runs, by the phase each can fail in. */
const OUTLINE_ROLE_PHASE: Partial<
  Record<OutlineSessionRole, CommitSyncCheckFailure["phase"]>
> = {
  check: "check",
  reconciler: "reconcile",
};

/** The Story whose commit-sync check or its reconciler runs in `conversationId`. */
export function findCommitSyncCheckRun(
  conversationId: string,
): CommitSyncCheckRun | undefined {
  let meta: ConversationMeta;
  try {
    meta = readConversationMeta(conversationId);
  } catch (error) {
    if (error instanceof IssueError && error.code === "not_found") {
      return undefined;
    }
    throw error;
  }
  if (meta.issueId === undefined || meta.outlineRole === undefined) return undefined;
  const phase = OUTLINE_ROLE_PHASE[meta.outlineRole];
  if (phase === undefined) return undefined;
  for (const issue of readAll().issues) {
    if (issue.kind !== "story") continue;
    const check = issue.commitSyncCheck;
    if (!check || check.outline !== meta.issueId) continue;
    const recorded =
      phase === "check" ? check.conversationId : check.reconcilerConversationId;
    if (recorded === conversationId) return { story: issue, check, phase };
  }
  return undefined;
}

/** Statuses a run end in `phase` may still move to `failed`. */
const FAILABLE_STATUSES = {
  check: ["checking", "waiting"],
  reconcile: ["reconciling"],
} as const satisfies Record<CommitSyncCheckFailure["phase"], readonly CommitSyncCheck["status"][]>;

/**
 * Classify a commit-sync check session's run end. A run that ends while the
 * record is still `checking`, or ends other than `finished`, moves the record
 * to `failed` with `failure: { phase: "check", reason }`. A run that ends
 * after Yes starts the reconciler.
 */
async function classifyCheckRun(
  { story, check }: CommitSyncCheckRun,
  conversationId: string,
  outcome: RunOutcome,
  sessions: ConversationMessageSessions,
): Promise<boolean> {
  if (check.status === "reconciling") {
    await launchCommitSyncReconciler(story.id, sessions);
    return true;
  }
  if (check.status === "settled" || check.status === "failed") return true;
  if (outcome.status === "finished" && check.status === "waiting") {
    return false;
  }
  const reason =
    outcome.status === "finished"
      ? OUTLINE_CHECK_NO_VERDICT_ERROR
      : runOutcomeFailureReason(outcome, "outline check run");
  await markCommitSyncCheckFailed(story.id, "check", reason, {
    allowedStatuses: FAILABLE_STATUSES.check,
    matchConversationId: conversationId,
  });
  return true;
}

/**
 * Classify the reconciler's run end: `finished` settles the record with
 * `verdict: "yes"` at the version Yes published; any other ending moves it to
 * `failed` with `failure: { phase: "reconcile", reason }`.
 */
async function classifyReconcilerRun(
  { story, check }: CommitSyncCheckRun,
  outcome: RunOutcome,
): Promise<void> {
  if (check.status !== "reconciling") return;
  if (outcome.status === "finished") {
    await settleCommitSyncCheck(story.id, check, {
      ...check,
      status: "settled",
      verdict: "yes",
    });
    return;
  }
  await markCommitSyncCheckFailed(
    story.id,
    "reconcile",
    runOutcomeFailureReason(outcome, "reconciler run"),
    { allowedStatuses: FAILABLE_STATUSES.reconcile },
  );
}

/**
 * Classify a run end in a commit-sync check's check session or reconciler.
 * Returns true when this handling claims the run, so a reconciler run is
 * never treated as a placement chain step or a review's reconciler.
 */
export async function classifyCommitSyncCheckRun(
  conversationId: string,
  outcome: RunOutcome,
  sessions: ConversationMessageSessions,
): Promise<boolean> {
  const found = findCommitSyncCheckRun(conversationId);
  if (!found) return false;
  if (found.phase === "check") {
    return classifyCheckRun(found, conversationId, outcome, sessions);
  }
  await classifyReconcilerRun(found, outcome);
  return true;
}

/**
 * Safe run-end entry point for `agent-sessions.ts`: classifies the run and, if
 * classification itself throws, records that error on the check rather than
 * aborting run-end settlement.
 */
export async function handleCommitSyncCheckRunEnd(
  conversationId: string,
  outcome: RunOutcome,
  sessions: ConversationMessageSessions,
): Promise<boolean> {
  try {
    return await classifyCommitSyncCheckRun(conversationId, outcome, sessions);
  } catch (err) {
    console.error(
      `commit-sync check classification failed for conversation ${conversationId}`,
      err,
    );
    try {
      const found = findCommitSyncCheckRun(conversationId);
      if (!found) return false;
      const updated = await markCommitSyncCheckFailed(
        found.story.id,
        found.phase,
        failureReason(err, "commit-sync check classification failed"),
        {
          allowedStatuses: FAILABLE_STATUSES[found.phase],
          ...(found.phase === "check" ? { matchConversationId: conversationId } : {}),
        },
      );
      return updated !== undefined;
    } catch (markErr) {
      console.error(
        `commit-sync check failure was not recorded for conversation ${conversationId}`,
        markErr,
      );
      return false;
    }
  }
}
