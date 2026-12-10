import {
  formatZodError,
  parseIssue,
  unchangedOutlineCheckBodySchema,
  type CommitSyncCheck,
  type CommitSyncCheckFailure,
  type ConversationMeta,
  type Issue,
  type UnchangedOutlineCheckBody,
} from "../schemas.js";
import { appendCommentLogRecords, buildStoredComment } from "./comment-append.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { readConversationMeta, type BusyLookup } from "./conversations.js";
import { latestOutlineVersion } from "./effort-outline.js";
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
  OUTLINE_CHECK_NO_VERDICT_ERROR,
  resumeOrStartEffortOutlineCheckSession,
  runOutcomeFailureReason,
  type RunOutcome,
} from "./outline-check-session.js";
import { removePendingDraftForNotNow } from "./outline-draft.js";
import { describeOutlineDraftOwner, readOutlineDraft } from "./outline-draft-store.js";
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
 * Atomically read and update `story.commitSyncCheck`. Returning `undefined`
 * from `patch` leaves the record untouched; `afterCommit` runs under the same
 * store lock after the Story write succeeds.
 */
function patchCommitSyncCheck(
  storyId: string,
  patch: (current: CommitSyncCheck) => CommitSyncCheck | undefined,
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
    const next = patch(story.commitSyncCheck);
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

/** Stories whose `commitSyncCheck` is `checking` without a live or starting run. */
export function pendingCommitSyncChecks(
  issues: readonly Issue[],
  sessions: BusyLookup,
): Story[] {
  const busy = busyInAnyProcess(sessions);
  return issues
    .filter(
      (issue): issue is Story =>
        issue.kind === "story" &&
        issue.commitSyncCheck?.status === "checking" &&
        !launchingStories.has(issue.id) &&
        !conversationHasLiveOrStartingRun(issue.commitSyncCheck.conversationId, busy),
    )
    .sort(
      (a, b) =>
        a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id),
    );
}

async function runCommitSyncCheckLaunch(
  storyId: string,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const story = readAll().issues.find(
    (issue): issue is Story => issue.id === storyId && issue.kind === "story",
  );
  const check = story?.commitSyncCheck;
  if (!story || !check || check.status !== "checking") return;
  if (conversationHasLiveOrStartingRun(check.conversationId, busyInAnyProcess(sessions))) {
    return;
  }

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
    // `failure.reason` is non-empty by schema, so an empty error message falls
    // back to a generic reason rather than failing persistence.
    const reason =
      (err instanceof Error ? err.message : String(err)).trim() ||
      "outline check failed to start";
    await markCommitSyncCheckFailed(storyId, "check", reason, {
      matchConversationId: recordedConversationId ?? null,
    });
  }
}

function launchCheckingStory(
  storyId: string,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const inFlight = launchingStories.get(storyId);
  if (inFlight) return inFlight;

  const task = runCommitSyncCheckLaunch(storyId, sessions);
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
  await launchCheckingStory(storyId, sessions);
}

/**
 * Launch or resume each pending `checking` Story without a live or starting
 * run.
 */
export async function drainCommitSyncChecks(
  stories: readonly Story[],
  sessions: ConversationMessageSessions,
): Promise<void> {
  for (const story of stories) {
    await launchCheckingStory(story.id, sessions);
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
  if (!("story" in draft) || draft.story !== storyId) {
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
      "commit-sync outline check changed while the verdict was recorded",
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

/**
 * `POST /api/issues/:storyId/outline-check/:action`. `unchanged` takes an
 * optional `{ descriptionUpdated: true }`; the other actions take an empty
 * body.
 */
export async function recordCommitSyncOutlineCheckAction(
  storyId: string,
  action: string,
  body: unknown,
): Promise<CommitSyncCheck> {
  if (action === "unchanged") {
    return recordCommitSyncOutlineCheckUnchanged(storyId, parseUnchangedOutlineCheckBody(body));
  }
  if (action === "proposed" || action === "not-now") {
    assertEmptyRequestBody(body, "invalid outline-check body");
    return action === "proposed"
      ? recordCommitSyncOutlineCheckProposed(storyId)
      : recordCommitSyncOutlineCheckNotNow(storyId);
  }
  throw new IssueError("validation", `unknown outline-check action "${action}"`);
}

/** The Story whose commit-sync outline check runs in `conversationId`. */
export function findCommitSyncCheckRun(
  conversationId: string,
): { story: Story; check: CommitSyncCheck } | undefined {
  let meta: ConversationMeta;
  try {
    meta = readConversationMeta(conversationId);
  } catch (error) {
    if (error instanceof IssueError && error.code === "not_found") {
      return undefined;
    }
    throw error;
  }
  if (meta.outlineRole !== "check" || meta.issueId === undefined) {
    return undefined;
  }
  for (const issue of readAll().issues) {
    if (issue.kind !== "story") continue;
    const check = issue.commitSyncCheck;
    if (
      check &&
      check.outline === meta.issueId &&
      check.conversationId === conversationId
    ) {
      return { story: issue, check };
    }
  }
  return undefined;
}

/**
 * Classify a commit-sync outline-check session run end. A run that ends while
 * the record is still `checking`, or ends other than `finished`, moves the
 * record to `failed` with `failure: { phase: "check", reason }`.
 */
export async function classifyCommitSyncCheckRun(
  conversationId: string,
  outcome: RunOutcome,
): Promise<boolean> {
  const found = findCommitSyncCheckRun(conversationId);
  if (!found) return false;
  const { story, check } = found;
  if (
    check.status === "settled" ||
    check.status === "failed" ||
    check.status === "reconciling"
  ) {
    return true;
  }
  if (outcome.status === "finished" && check.status === "waiting") {
    return false;
  }
  const reason =
    outcome.status === "finished"
      ? OUTLINE_CHECK_NO_VERDICT_ERROR
      : runOutcomeFailureReason(outcome, "outline check run");
  await markCommitSyncCheckFailed(story.id, "check", reason, {
    allowedStatuses: ["checking", "waiting"],
    matchConversationId: conversationId,
  });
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
): Promise<boolean> {
  try {
    return await classifyCommitSyncCheckRun(conversationId, outcome);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `commit-sync check classification failed for conversation ${conversationId}`,
      err,
    );
    try {
      const found = findCommitSyncCheckRun(conversationId);
      if (!found) return false;
      const reason = message.trim() || "commit-sync check classification failed";
      const updated = await markCommitSyncCheckFailed(
        found.story.id,
        "check",
        reason,
        {
          allowedStatuses: ["checking", "waiting"],
          matchConversationId: conversationId,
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
