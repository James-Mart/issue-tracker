import { randomUUID } from "crypto";
import type { ConversationMeta, Issue } from "../schemas.js";
import type {
  ReviewRecordView,
  ReviewSubmission,
  StandardsAssessment,
} from "../schemas/review.js";
import { parseRetryReviewSubmissionBody } from "../schemas/review.js";
import type { AgentSessions } from "./agent-sessions.js";
import { resumeCoordinator } from "./bring-in-coordinator.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import {
  createConversation,
  deleteConversation,
  readConversationMeta,
  startConversationPrompt,
  type BusyLookup,
} from "./conversations.js";
import { IssueError } from "./errors.js";
import {
  appendComment,
  readAll,
  readComments,
  readIssueOrThrow,
  readReviewOrThrow,
  readStoryOrThrow,
} from "./issues.js";
import { submittableRootIds } from "../../src/features/reviews/lib/review-submittable.js";
import { isRetryableSubmission } from "../review-submission-status.js";
import { startEffortPlacementSession } from "./effort-placement-session.js";
import {
  splitSubmissionThreads,
  submissionThreads,
} from "./review-submission-threads.js";
import { runSingleFlight } from "./outline-check-queue.js";
import {
  OUTLINE_CHECK_NO_VERDICT_ERROR,
  runOutcomeFailureReason,
  type RunOutcome,
} from "./outline-check-session.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import {
  findOutlineCheckRun,
  initialOutlineCheck,
  launchOutlineCheck,
  outlineCheckPending,
  outlineCheckTaskerLines,
  promoteQueuedReviewOutlineCheck,
  retryOutlineCheckForSubmission,
} from "./review-outline-check.js";
import { requireProject } from "./require-project.js";
import { readReviewView, requireReviewStory, updateStoredReview } from "./reviews.js";
import { REVIEW_TASKER_ROLE } from "./review-tasker-runs.js";
import { loadRoleModelPin } from "./role-bodies.js";
import { busyInAnyProcess } from "./source-supersession.js";

export {
  conversationIdFromReviewTaskerDelegation,
  REVIEW_TASKER_ROLE,
  reviewTaskerConversationIds,
  reviewTaskerDelegationId,
  reviewTaskerRunsForIssue,
  taskerAgentRunStatus,
} from "./review-tasker-runs.js";

const launchingReviewChecks = new Map<string, Promise<void>>();

export const NO_READY_THREADS_ERROR = "no threads are ready to task";

export const SUBMISSION_TASKING_ERROR = "a submission is already tasking";

export const NO_RETRYABLE_SUBMISSION_ERROR = "no submission to retry";

export { OUTLINE_CHECK_NO_VERDICT_ERROR };

export function mergedStoryTaskingError(storyId: string): string {
  return `story "${storyId}" is merged — Tasks can't be appended`;
}

export type TaskingRunOutcome = RunOutcome;

function submittableThreadIds(
  reviewId: string,
  submissions: readonly ReviewSubmission[],
): string[] {
  return submittableRootIds(readComments(reviewId).threads, submissions);
}

/** Re-read under the store lock. Another submission can land after the first read. */
export function assertThreadsStillSubmittable(
  reviewId: string,
  submissions: readonly ReviewSubmission[],
  threadIds: readonly string[],
): void {
  const readyNow = new Set(submittableThreadIds(reviewId, submissions));
  if (threadIds.some((id) => !readyNow.has(id))) {
    throw new IssueError(
      "conflict",
      "ready threads changed before the submission was recorded",
    );
  }
}

function taskingPrompt(
  review: ReviewRecordView,
  submission: ReviewSubmission,
  threadIds: string[],
): string {
  return [
    `Review: ${review.id}`,
    `Story: ${requireReviewStory(review)}`,
    `Threads: ${threadIds.join(", ")}`,
    ...outlineCheckTaskerLines(submission),
  ].join("\n");
}

function submissionBase(
  submission: ReviewSubmission,
): Omit<ReviewSubmission, "status" | "taskIds" | "error"> {
  return {
    id: submission.id,
    at: submission.at,
    ...(submission.summaryCommentId
      ? { summaryCommentId: submission.summaryCommentId }
      : {}),
    threadIds: submission.threadIds,
    ...(submission.conversationId
      ? { conversationId: submission.conversationId }
      : {}),
    ...(submission.coordinatorResumed ? { coordinatorResumed: true as const } : {}),
    ...(submission.reconcilerConversationId
      ? { reconcilerConversationId: submission.reconcilerConversationId }
      : {}),
    ...(submission.standards ? { standards: submission.standards } : {}),
    ...(submission.outlineCheck ? { outlineCheck: submission.outlineCheck } : {}),
  };
}

function taskingSubmission(
  submission: ReviewSubmission,
  taskIds: string[] | undefined,
): Extract<ReviewSubmission, { status: "tasking" }> {
  return {
    ...submissionBase(submission),
    status: "tasking",
    ...(taskIds && taskIds.length > 0 ? { taskIds } : {}),
  };
}

function failedSubmission(
  submission: ReviewSubmission,
  error: string,
  taskIds: string[],
): ReviewSubmission {
  return {
    ...submissionBase(submission),
    status: "failed",
    ...(taskIds.length > 0 ? { taskIds } : {}),
    error,
  };
}

function doneSubmission(
  submission: ReviewSubmission,
  taskIds: string[],
): Extract<ReviewSubmission, { status: "done" }> {
  return {
    ...submissionBase(submission),
    status: "done",
    taskIds,
  };
}

function incompleteSubmission(
  submission: ReviewSubmission,
  taskIds: string[],
): Extract<ReviewSubmission, { status: "incomplete" }> {
  return {
    ...submissionBase(submission),
    status: "incomplete",
    ...(taskIds.length > 0 ? { taskIds } : {}),
  };
}

function failureReason(outcome: TaskingRunOutcome, run = "tasking run"): string {
  return runOutcomeFailureReason(outcome, run);
}

function settledSubmission(
  submission: ReviewSubmission,
  split: { taskIds: string[]; openThreadIds: string[] },
  whenOpen: (taskIds: string[]) => ReviewSubmission,
): ReviewSubmission {
  if (split.openThreadIds.length === 0) return doneSubmission(submission, split.taskIds);
  return whenOpen(split.taskIds);
}

async function completeWhenSettled(
  projectId: string,
  review: ReviewRecordView,
  submission: ReviewSubmission,
  split: { taskIds: string[]; openThreadIds: string[] },
  sessions: ConversationMessageSessions,
): Promise<boolean> {
  const next = settledSubmission(submission, split, () => submission);
  if (next.status !== "done") return false;
  replaceSubmission(projectId, review.id, submission.id, next);
  await followUpDoneSubmission(projectId, review, next, sessions);
  return true;
}

function assertStoryOpenForTasking(storyId: string) {
  const story = readIssueOrThrow(storyId);
  if (story.kind !== "story") {
    throw new IssueError("validation", `issue "${storyId}" is not a story`);
  }
  if (story.merged) {
    throw new IssueError("validation", mergedStoryTaskingError(storyId));
  }
  return story;
}

export function assertNoTasking(submissions: readonly { status: string }[]): void {
  if (submissions.some((item) => item.status === "tasking")) {
    throw new IssueError("conflict", SUBMISSION_TASKING_ERROR);
  }
}

function replaceSubmission(
  projectId: string,
  reviewId: string,
  submissionId: string,
  next: ReviewSubmission,
): ReviewRecordView {
  return updateStoredReview(projectId, reviewId, (current) => {
    const index = current.submissions.findIndex(
      (item) => item.id === submissionId,
    );
    if (index < 0) {
      throw new IssueError("not_found", `unknown submission "${submissionId}"`);
    }
    const submissions = current.submissions.slice();
    const stored = current.submissions[index]!;
    // A standards launch, an outline check launch, or a check verdict may land
    // between this snapshot and the lock. Tasking edits neither, so keep the
    // stored copies.
    submissions[index] = {
      ...next,
      ...(stored.standards ? { standards: stored.standards } : {}),
      ...(stored.outlineCheck ? { outlineCheck: stored.outlineCheck } : {}),
    };
    return {
      ...current,
      updatedAt: new Date().toISOString(),
      submissions,
    };
  });
}

async function markStartFailed(
  projectId: string,
  review: ReviewRecordView,
  submission: ReviewSubmission,
  message: string,
): Promise<void> {
  const split = submissionThreads(review, submission, readAll().issues);
  replaceSubmission(
    projectId,
    review.id,
    submission.id,
    settledSubmission(submission, split, (taskIds) =>
      failedSubmission(submission, message, taskIds),
    ),
  );
}

/** Post the optional summary comment, then the fields every new submission carries. */
export async function newSubmissionFields(
  reviewId: string,
  summary: string | undefined,
  threadIds: string[],
): Promise<Pick<ReviewSubmission, "id" | "at" | "summaryCommentId" | "threadIds">> {
  const summaryComment = summary
    ? await appendComment(reviewId, { role: "human", body: summary })
    : undefined;
  return {
    id: randomUUID(),
    at: new Date().toISOString(),
    ...(summaryComment ? { summaryCommentId: summaryComment.id } : {}),
    threadIds,
  };
}

/** Record a tasking submission of every submittable thread. The route starts the tasker. */
export async function submitReviewAsTasks(
  projectId: string,
  reviewId: string,
  summary: string | undefined,
  standards?: StandardsAssessment,
  sessions?: BusyLookup,
): Promise<ReviewRecordView> {
  const project = requireProject(projectId);
  const review = readReviewView(project, reviewId);
  const storyId = requireReviewStory(review);
  assertStoryOpenForTasking(storyId);
  assertNoTasking(review.submissions);
  const threadIds = submittableThreadIds(reviewId, review.submissions);
  if (threadIds.length === 0) {
    throw new IssueError("validation", NO_READY_THREADS_ERROR);
  }
  requireProjectWorkspace(project);

  const fields = await newSubmissionFields(reviewId, summary, threadIds);
  const busy = busyInAnyProcess(sessions);

  updateStoredReview(project, reviewId, (current, _view, issues) => {
    const story = assertStoryOpenForTasking(storyId);
    assertNoTasking(current.submissions);
    assertThreadsStillSubmittable(reviewId, current.submissions, threadIds);
    const now = new Date().toISOString();
    const outlineCheck = initialOutlineCheck(story, issues, busy, now);
    const submission: ReviewSubmission = {
      ...fields,
      status: "tasking",
      ...(standards ? { standards } : {}),
      ...(outlineCheck ? { outlineCheck } : {}),
    };
    return {
      ...current,
      updatedAt: submission.at,
      submissions: [...current.submissions, submission],
    };
  });

  return readReviewView(project, reviewId);
}

async function launchTasking(
  projectId: string,
  review: ReviewRecordView,
  submission: ReviewSubmission,
  conversationId: string,
  prompt: string,
  sessions: ConversationMessageSessions,
  persistPrompt: boolean,
): Promise<void> {
  try {
    const started = await startConversationPrompt(
      conversationId,
      prompt,
      sessions,
      persistPrompt ? undefined : { persistPrompt: false },
    );
    if (!started.ok) {
      await markStartFailed(projectId, review, submission, started.message);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await markStartFailed(projectId, review, submission, message);
  }
}

function submissionNeedsCoordinator(
  submission: ReviewSubmission | undefined,
): submission is Extract<ReviewSubmission, { status: "done" }> {
  return (
    submission !== undefined &&
    submission.status === "done" &&
    submission.taskIds.length > 0 &&
    submission.coordinatorResumed !== true
  );
}

function implementingWorkRootId(storyId: string): string {
  return readStoryOrThrow(storyId).partOf;
}

/**
 * Start the reconciler on the reviewed Story at the version the tasker
 * stamped. Returns that session id, or undefined when none was started.
 */
async function startReviewedStoryReconciler(
  review: Pick<ReviewRecordView, "id">,
  storyId: string,
  submission: Extract<ReviewSubmission, { status: "done" }>,
  sessions: ConversationMessageSessions,
): Promise<string | undefined> {
  const check = submission.outlineCheck;
  if (!check?.amended || check.version === undefined) return undefined;
  try {
    const meta = await startEffortPlacementSession(
      check.outline,
      {
        role: "reconciler",
        version: check.version,
        rootId: implementingWorkRootId(storyId),
        storyId,
      },
      sessions,
    );
    return meta.id;
  } catch (err) {
    // Tasking already recorded done. Linked roots stay `behind` the new
    // version, which the Effort page shows; the error is logged for follow-up.
    console.error(
      `reconciler did not start for outline "${check.outline}" after review ${review.id} on story ${storyId}`,
      err,
    );
    return undefined;
  }
}

/**
 * A submission just became done. An amended outline starts the reconciler
 * and the coordinator waits until that run ends. Any other done submission
 * brings the coordinator in now.
 */
async function followUpDoneSubmission(
  projectId: string,
  review: Pick<ReviewRecordView, "id" | "story">,
  submission: Extract<ReviewSubmission, { status: "done" }>,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const storyId = requireReviewStory(review);
  const reconcilerConversationId = await startReviewedStoryReconciler(
    review,
    storyId,
    submission,
    sessions,
  );
  if (reconcilerConversationId) {
    replaceSubmission(projectId, review.id, submission.id, {
      ...submission,
      reconcilerConversationId,
    });
    return;
  }
  await bringCoordinatorForDone(projectId, review, submission, sessions);
}

/**
 * The reconciler a review started has ended. Bring in that review's
 * coordinator. Returning true keeps placement from treating the run as a
 * chain step and starting plan polish.
 */
export async function resumeCoordinatorAfterReconciler(
  conversationId: string,
  sessions: ConversationMessageSessions,
): Promise<boolean> {
  const found = findReconcilerFollowUp(conversationId);
  if (!found) return false;
  await bringCoordinatorForDone(found.projectId, found.review, found.submission, sessions);
  return true;
}

function findReconcilerFollowUp(conversationId: string):
  | {
      projectId: string;
      review: ReviewRecordView;
      submission: Extract<ReviewSubmission, { status: "done" }>;
    }
  | undefined {
  let meta: ConversationMeta;
  try {
    meta = readConversationMeta(conversationId);
  } catch (error) {
    if (error instanceof IssueError && error.code === "not_found") return undefined;
    throw error;
  }
  if (meta.outlineRole !== "reconciler") return undefined;
  const issues = readAll().issues;
  for (const issue of issues) {
    if (issue.kind !== "review" || issue.partOf !== meta.projectId) continue;
    const submission = issue.submissions.find(
      (item): item is Extract<ReviewSubmission, { status: "done" }> =>
        item.status === "done" && item.reconcilerConversationId === conversationId,
    );
    if (!submission) continue;
    return {
      projectId: issue.partOf,
      review: readReviewView(issue.partOf, issue.id, issues),
      submission,
    };
  }
  return undefined;
}

async function bringCoordinatorForDone(
  projectId: string,
  review: Pick<ReviewRecordView, "id" | "story">,
  submission: ReviewSubmission,
  sessions: ConversationMessageSessions,
): Promise<void> {
  if (!submissionNeedsCoordinator(submission)) return;
  const storyId = requireReviewStory(review);
  try {
    await resumeCoordinator(implementingWorkRootId(storyId), sessions);
  } catch (err) {
    // Tasking already recorded done. A coordinator delivery failure must
    // not roll that back; the error is logged for follow-up.
    console.error(
      `coordinator was not brought in after review ${review.id} on story ${storyId}`,
      err,
    );
    return;
  }
  replaceSubmission(projectId, review.id, submission.id, {
    ...submission,
    coordinatorResumed: true,
  });
}

/** The conversation running this submission's phase: a pending outline check, else the tasker. */
function phaseConversationId(submission: ReviewSubmission): string | undefined {
  return outlineCheckPending(submission)
    ? submission.outlineCheck.conversationId
    : submission.conversationId;
}

/**
 * Start the outline check while it is pending; otherwise create the tasker
 * conversation if this submission does not have one, then start the run.
 * Called after the submit or retry response, and when a check settles. A
 * failure is stored on the submission.
 */
export async function launchRecordedSubmission(
  projectId: string,
  reviewId: string,
  submissionId: string,
  kind: "start" | "retry",
  sessions: ConversationMessageSessions,
): Promise<void> {
  const review = readReviewView(projectId, reviewId);
  const submission = review.submissions.find((item) => item.id === submissionId);
  // A second finish callback, or a launch that already attached a conversation,
  // must not start another check or tasker. A queued check waits for the launcher.
  if (!submission || submission.status !== "tasking") return;
  if (submission.outlineCheck?.status === "queued") return;
  if (kind === "start" && phaseConversationId(submission)) return;

  try {
    const story = assertStoryOpenForTasking(requireReviewStory(review));
    const linked = submissionThreads(review, submission, readAll().issues);
    if (await completeWhenSettled(projectId, review, submission, linked, sessions)) {
      return;
    }

    const threadIds = linked.openThreadIds;
    if (outlineCheckPending(submission)) {
      await launchOutlineCheck(projectId, review, story.id, submission, threadIds, sessions);
      return;
    }
    const prompt = taskingPrompt(review, submission, threadIds);
    let current: ReviewSubmission = submission;
    const persisted = submission.conversationId !== undefined;
    if (!submission.conversationId) {
      const meta = await createConversation({
        title: `Tasking ${story.title}`,
        projectId,
        model: loadRoleModelPin(REVIEW_TASKER_ROLE),
        issueId: reviewId,
        channel: "review",
        role: REVIEW_TASKER_ROLE,
        message: prompt,
      });
      current = taskingSubmission(
        { ...submission, conversationId: meta.id },
        submission.taskIds,
      );
      try {
        replaceSubmission(projectId, reviewId, submissionId, current);
      } catch (err) {
        await deleteConversation(meta.id);
        throw err;
      }
    }

    const conversationId = current.conversationId;
    if (!conversationId) {
      throw new Error(`submission "${submissionId}" has no tasker conversation`);
    }
    await launchTasking(
      projectId,
      review,
      current,
      conversationId,
      prompt,
      sessions,
      kind === "retry" && persisted,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const latest =
      readReviewView(projectId, reviewId).submissions.find(
        (item) => item.id === submission.id,
      ) ?? submission;
    if (latest.status !== "tasking") {
      // Classified while this launch was still starting. Leave that record.
      return;
    }
    try {
      await markStartFailed(projectId, review, latest, message);
    } catch (markErr) {
      // The submission is already recorded as tasking, and the HTTP response
      // has been sent. A markStartFailed failure must not reject this background
      // launch; log it for follow-up, same as bringCoordinatorForDone.
      console.error(
        `could not record tasking failure for submission ${submission.id}:`,
        markErr,
      );
    }
  }
}

export function isLaunchingReviewOutlineCheck(
  reviewId: string,
  submissionId: string,
): boolean {
  return launchingReviewChecks.has(`${reviewId}:${submissionId}`);
}

/**
 * Move a queued review outline check to `checking` while it is still the one
 * its Effort starts next, then launch it as a review check so its tasker still
 * starts only after it settles.
 */
export function startQueuedReviewOutlineCheck(
  projectId: string,
  reviewId: string,
  submissionId: string,
  sessions: ConversationMessageSessions,
): Promise<void> {
  return runSingleFlight(launchingReviewChecks, `${reviewId}:${submissionId}`, async () => {
    const promoted = promoteQueuedReviewOutlineCheck(
      projectId,
      reviewId,
      submissionId,
      busyInAnyProcess(sessions),
    );
    if (!promoted) return;
    await launchRecordedSubmission(
      projectId,
      reviewId,
      submissionId,
      promoted.conversationId ? "retry" : "start",
      sessions,
    );
  });
}

export async function retryReviewSubmission(
  projectId: string,
  reviewId: string,
  submissionId: string,
  body: unknown,
  sessions: AgentSessions,
): Promise<ReviewRecordView> {
  const parsed = parseRetryReviewSubmissionBody(body);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  const project = requireProject(projectId);
  const review = readReviewView(project, reviewId);
  const storyId = requireReviewStory(review);
  assertStoryOpenForTasking(storyId);

  let finished: Extract<ReviewSubmission, { status: "done" }> | undefined;
  const busy = busyInAnyProcess(sessions);
  updateStoredReview(project, reviewId, (current, view, issues) => {
    assertStoryOpenForTasking(storyId);
    assertNoTasking(current.submissions);
    const index = current.submissions.findIndex((item) => item.id === submissionId);
    if (index < 0) {
      throw new IssueError("not_found", `unknown submission "${submissionId}"`);
    }
    const submission = current.submissions[index]!;
    if (!isRetryableSubmission(submission)) {
      throw new IssueError(
        "validation",
        `submission "${submissionId}" is ${submission.status}`,
      );
    }
    const now = new Date().toISOString();
    const split = submissionThreads(view, submission, issues);
    const next = nextRetrySubmission(
      reviewId,
      submission,
      split,
      issues,
      busy,
      sessions,
      now,
      new Set(),
    );
    if (next.status === "tasking") requireProjectWorkspace(project);
    if (next.status === "done") finished = next;
    const submissions = current.submissions.slice();
    submissions[index] = next;
    return {
      ...current,
      updatedAt: now,
      submissions,
    };
  });

  if (finished) {
    await followUpDoneSubmission(project, review, finished, sessions);
  }
  return readReviewView(project, reviewId);
}

/**
 * Handled threads become done. Leftovers return to tasking unless the run
 * that retry would restart, the outline check while it is pending or else
 * the tasker, is already active.
 */
function nextRetrySubmission(
  reviewId: string,
  submission: Extract<ReviewSubmission, { status: "incomplete" | "failed" }>,
  split: { taskIds: string[]; openThreadIds: string[] },
  issues: readonly Issue[],
  busy: BusyLookup,
  sessions: AgentSessions,
  now: string,
  claimedEfforts: Set<string>,
): ReviewSubmission {
  return settledSubmission(submission, split, (taskIds) => {
    const conversationId = phaseConversationId(submission);
    if (conversationId && sessions.getActiveRun(conversationId)) {
      throw new IssueError("conflict", "a tasking run is already active");
    }
    const outlineCheck = retryOutlineCheckForSubmission(
      reviewId,
      submission,
      issues,
      busy,
      now,
      claimedEfforts,
    );
    const next = outlineCheck ? { ...submission, outlineCheck } : submission;
    return taskingSubmission(next, taskIds);
  });
}

/**
 * Retry every incomplete or failed submission. Threads already handled
 * become done; every leftover returns to tasking in one write.
 */
export async function retryOpenReviewSubmissions(
  projectId: string,
  reviewId: string,
  body: unknown,
  sessions: AgentSessions,
): Promise<ReviewRecordView> {
  const parsed = parseRetryReviewSubmissionBody(body);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  const project = requireProject(projectId);
  const review = readReviewView(project, reviewId);
  const storyId = requireReviewStory(review);
  assertStoryOpenForTasking(storyId);

  let finished: Extract<ReviewSubmission, { status: "done" }>[] = [];
  const busy = busyInAnyProcess(sessions);
  updateStoredReview(project, reviewId, (current, view, issues) => {
    assertStoryOpenForTasking(storyId);
    assertNoTasking(current.submissions);
    const now = new Date().toISOString();
    const claimedEfforts = new Set<string>();
    const done: Extract<ReviewSubmission, { status: "done" }>[] = [];
    let any = false;
    let needsLaunch = false;
    const submissions = current.submissions.map((submission) => {
      if (!isRetryableSubmission(submission)) return submission;
      any = true;
      const split = submissionThreads(view, submission, issues);
      const next = nextRetrySubmission(
        reviewId,
        submission,
        split,
        issues,
        busy,
        sessions,
        now,
        claimedEfforts,
      );
      if (next.status === "done") done.push(next);
      if (next.status === "tasking") needsLaunch = true;
      return next;
    });
    if (!any) throw new IssueError("validation", NO_RETRYABLE_SUBMISSION_ERROR);
    if (needsLaunch) requireProjectWorkspace(project);
    finished = done;
    return {
      ...current,
      updatedAt: now,
      submissions,
    };
  });

  for (const done of finished) {
    await followUpDoneSubmission(project, review, done, sessions);
  }
  return readReviewView(project, reviewId);
}

/** The review a review-channel conversation is anchored to, if it still exists. */
export function reviewOfConversation(
  meta: ConversationMeta,
  issues: Issue[],
): ReviewRecordView | undefined {
  if (meta.channel !== "review" || meta.issueId === undefined) return undefined;
  const reviewId = meta.issueId;
  if (!issues.some((issue) => issue.id === reviewId && issue.kind === "review")) {
    return undefined;
  }
  return readReviewView(meta.projectId, reviewId, issues);
}

function findTaskingSubmission(conversationId: string):
  | {
      projectId: string;
      review: ReviewRecordView;
      submission: ReviewSubmission;
    }
  | undefined {
  const meta = readConversationMeta(conversationId);
  const review = reviewOfConversation(meta, readAll().issues);
  if (!review) return undefined;
  const submission = review.submissions.find(
    (item) => item.conversationId === conversationId && item.status === "tasking",
  );
  if (!submission) return undefined;
  return { projectId: meta.projectId, review, submission };
}

/**
 * An outline check run ended. A settled check starts the tasker, and a check
 * waiting at the outline gate holds for the human's answer. Any other end
 * fails the submission, and Retry runs the check again.
 */
async function classifyOutlineCheckRun(
  conversationId: string,
  outcome: TaskingRunOutcome,
  sessions: ConversationMessageSessions,
): Promise<boolean> {
  const found = findOutlineCheckRun(conversationId);
  if (!found) return false;
  const { projectId, review, submission } = found;
  const check = submission.outlineCheck;
  if (check.status === "settled") {
    await launchRecordedSubmission(projectId, review.id, submission.id, "start", sessions);
    return true;
  }
  if (outcome.status === "finished" && check.status === "waiting") return false;
  const reason =
    outcome.status === "finished"
      ? OUTLINE_CHECK_NO_VERDICT_ERROR
      : failureReason(outcome, "outline check run");
  await markStartFailed(projectId, review, submission, reason);
  return true;
}

export async function classifyReviewTaskingRun(
  conversationId: string,
  outcome: TaskingRunOutcome,
  sessions: ConversationMessageSessions,
): Promise<boolean> {
  const found = findTaskingSubmission(conversationId);
  if (!found) return classifyOutlineCheckRun(conversationId, outcome, sessions);
  const { projectId, review, submission } = found;
  const issues = readAll().issues;

  let saved: ReviewSubmission | undefined;
  updateStoredReview(projectId, review.id, (current) => {
    const index = current.submissions.findIndex(
      (item) => item.id === submission.id && item.status === "tasking",
    );
    if (index < 0) return current;
    const currentSubmission = current.submissions[index]!;
    const split = submissionThreads(review, currentSubmission, issues);
    const submissions = current.submissions.slice();
    const next = settledSubmission(currentSubmission, split, (taskIds) =>
      outcome.status === "finished"
        ? incompleteSubmission(currentSubmission, taskIds)
        : failedSubmission(currentSubmission, failureReason(outcome), taskIds),
    );
    saved = next;
    submissions[index] = next;
    return {
      ...current,
      updatedAt: new Date().toISOString(),
      submissions,
    };
  });
  if (!saved) return false;

  if (saved.status === "done") {
    await followUpDoneSubmission(projectId, review, saved, sessions);
  }
  return true;
}

export function failReviewTaskingClassification(
  conversationId: string,
  message: string,
): boolean {
  const found =
    findTaskingSubmission(conversationId) ?? findOutlineCheckRun(conversationId);
  if (!found) return false;
  const reason = message.trim() || "review tasking classification failed";
  const split = submissionThreads(found.review, found.submission, readAll().issues);
  replaceSubmission(
    found.projectId,
    found.review.id,
    found.submission.id,
    settledSubmission(found.submission, split, (taskIds) =>
      failedSubmission(found.submission, reason, taskIds),
    ),
  );
  return true;
}

/**
 * Resolving, unresolving, or linking a thread can finish its submission.
 * A `done` submission stays done. A `tasking` submission waits for the run.
 */
export function reevaluateReviewSubmissions(reviewId: string, threadId: string): void {
  const review = readReviewOrThrow(reviewId);
  const affected = review.submissions.some(
    (submission) =>
      isRetryableSubmission(submission) && submission.threadIds.includes(threadId),
  );
  if (!affected) return;
  const issues = readAll().issues;
  const threads = readComments(reviewId, issues).threads;
  updateStoredReview(review.partOf, reviewId, (current) => {
    let changed = false;
    const submissions = current.submissions.map((submission) => {
      if (
        !isRetryableSubmission(submission) ||
        !submission.threadIds.includes(threadId)
      ) {
        return submission;
      }
      const split = splitSubmissionThreads(submission, threads, issues, review.story);
      const next = settledSubmission(submission, split, () => submission);
      if (next === submission) return submission;
      changed = true;
      return next;
    });
    if (!changed) return current;
    return {
      ...current,
      updatedAt: new Date().toISOString(),
      submissions,
    };
  });
}
