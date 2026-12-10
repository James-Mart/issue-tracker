import { nextSiblingOrder } from "../order.js";
import { parseIssue, type Issue } from "../schemas/issue.js";
import {
  parseOpenReviewBody,
  type ReviewIssue,
  type ReviewRecordView,
} from "../schemas/review.js";
import type { ReviewPrSource, ReviewSubmission } from "../schemas/review-state.js";
import {
  collectDescendantCommits,
  listPullRequestCommits,
  type BranchCommit,
} from "./change.js";
import { parsePrUrl } from "./delivery.js";
import { derive } from "./derive.js";
import { errorAfterCommit, IssueError } from "./errors.js";
import {
  assertGuestAllowsOutwardEffect,
  GUEST_REFUSED_WORKTREE_CREATE,
} from "./guest-outward-effects.js";
import {
  attemptReviewWorktreeRemoval,
  ensureReviewWorktree,
  reviewKeepsOwnWorktree,
} from "./review-worktree.js";
import { problemsFor } from "./integrity.js";
import {
  commitIssueBatch,
  ensureMigrations,
  readAll,
  readIssueOrThrow,
  serialize,
  update,
} from "./issues.js";
import { withIssuesStoreLock } from "./issues-store-lock.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import {
  commitPullRequestEffort,
  pullRequestEffortRecords,
} from "./pull-request-effort.js";
import { compareReviewsByCreated, reviewLifecycle } from "./review-lifecycle.js";
import { presentSubmissions } from "./review-submission-threads.js";
import { resolveReviewPr, type ResolvedReviewPr } from "./review-pr.js";
import { requireProject } from "./require-project.js";
import { idsOccupyingStore } from "./effort-store.js";
import { uniqueSlug } from "./slug.js";
import { assertStoreWritable } from "./store-read-only.js";
import { ancestorChain, subtreeIds } from "./subtree.js";
import { refuseSupersededWorkRoot } from "./superseded-work-root.js";
import { createPullRequestStoryWorktree } from "./worktree.js";

type Story = Extract<Issue, { kind: "story" }>;

export function requireStoryInProject(
  projectId: string,
  storyId: string,
  issues?: Issue[],
): Story {
  const graph = issues ?? readAll().issues;
  const found = graph.find((issue) => issue.id === storyId);
  const story = found ?? readIssueOrThrow(storyId);
  if (story.kind !== "story") {
    throw new IssueError(
      "validation",
      `target "${storyId}" is not a story`,
    );
  }
  const project = ancestorChain(storyId, graph)[0]!;
  if (project.id !== projectId) {
    throw new IssueError(
      "validation",
      `story "${storyId}" is outside project "${projectId}"`,
    );
  }
  return story;
}

function assertStoryHasTaskCommits(storyId: string): void {
  if (collectDescendantCommits(storyId).length === 0) {
    throw new IssueError(
      "validation",
      `story "${storyId}" has no task commits`,
    );
  }
}

function requireReview(
  projectId: string,
  reviewId: string,
  issues: readonly Issue[],
): ReviewIssue {
  const issue = issues.find((candidate) => candidate.id === reviewId);
  if (!issue) throw new IssueError("not_found", `unknown review "${reviewId}"`);
  if (issue.kind !== "review") {
    throw new IssueError("validation", `"${reviewId}" is not a review`);
  }
  if (issue.partOf !== projectId) {
    throw new IssueError(
      "validation",
      `review "${reviewId}" belongs to project "${issue.partOf}"`,
    );
  }
  return issue;
}

function reviewOfStory(
  projectId: string,
  storyId: string,
  issues: readonly Issue[],
): ReviewIssue | undefined {
  const review = storedReviewForStory(storyId, issues);
  return review?.partOf === projectId ? review : undefined;
}

function storyForReview(review: ReviewIssue, byId: ReadonlyMap<string, Issue>): Story {
  const storyId = requireReviewStory(review);
  const story = byId.get(storyId);
  if (story?.kind !== "story") {
    throw new IssueError("validation", `review story "${storyId}" is not a story`);
  }
  return story;
}

function reviewLifecycleFor(
  review: ReviewIssue,
  byId: ReadonlyMap<string, Issue>,
): ReturnType<typeof reviewLifecycle> {
  if (!review.story) {
    return review.archived
      ? { status: "archived", archivedReason: "explicit" }
      : { status: "open" };
  }
  return reviewLifecycle(review, storyForReview(review, byId));
}

/** Pull-request URL a review reads: its stored source, or its Story's `prUrl`. */
export function reviewPullRequestUrl(
  review: { pr?: { url: string }; story?: string },
  byId: ReadonlyMap<string, Issue>,
): string | undefined {
  if (review.pr) return review.pr.url;
  if (!review.story) return undefined;
  const story = byId.get(review.story);
  return story?.kind === "story" ? story.prUrl : undefined;
}

function toView(
  review: ReviewIssue,
  issues: Issue[],
  byId: ReadonlyMap<string, Issue> = new Map(issues.map((issue) => [issue.id, issue])),
): ReviewRecordView {
  const prUrl = review.pr ? undefined : reviewPullRequestUrl(review, byId);
  return {
    ...review,
    ...reviewLifecycleFor(review, byId),
    submissions: presentSubmissions(review, issues),
    ...(prUrl ? { prUrl } : {}),
  };
}

export function requireReviewStory(review: { id: string; story?: string }): string {
  if (!review.story) {
    throw new IssueError("validation", `review "${review.id}" has no story`);
  }
  return review.story;
}

export function listReviewViews(
  projectId: string,
  storyId?: string,
  issues?: Issue[],
): { reviews: ReviewRecordView[] } {
  const id = requireProject(projectId);
  const graph = issues ?? readAll().issues;
  if (storyId !== undefined) {
    const review = reviewOfStory(id, storyId, graph);
    return { reviews: review ? [toView(review, graph)] : [] };
  }
  const byId = new Map(graph.map((issue) => [issue.id, issue]));
  const reviews = graph
    .filter((issue): issue is ReviewIssue => issue.kind === "review" && issue.partOf === id)
    .sort(compareReviewsByCreated);
  return { reviews: reviews.map((review) => toView(review, graph, byId)) };
}

/** The review issue whose source is this Story, without the read-model fields. */
export function storedReviewForStory(
  storyId: string,
  issues: readonly Issue[] = readAll().issues,
): ReviewIssue | undefined {
  return issues.find(
    (issue): issue is ReviewIssue => issue.kind === "review" && issue.story === storyId,
  );
}

export function readReviewView(
  projectId: string,
  reviewId: string,
  issues?: Issue[],
): ReviewRecordView {
  const id = requireProject(projectId);
  const graph = issues ?? readAll().issues;
  return toView(requireReview(id, reviewId, graph), graph);
}

function parsedReview(fields: Parameters<typeof parseIssue>[0]): ReviewIssue {
  const parsed = parseIssue(fields);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  if (parsed.issue.kind !== "review") {
    throw new IssueError("validation", `"${parsed.issue.id}" is not a review`);
  }
  return parsed.issue;
}

function reviewShell(projectId: string, issues: Issue[], now: string, archived: boolean) {
  return {
    kind: "review" as const,
    partOf: projectId,
    archived,
    marks: { all: {}, commits: {} },
    submissions: [],
    order: nextSiblingOrder(issues, "review", projectId, undefined),
    createdAt: now,
    updatedAt: now,
  };
}

/** A new, unwritten review of a Story, with an id none of `takenIds` uses. */
export function buildReviewIssue(
  story: Story,
  projectId: string,
  issues: Issue[],
  takenIds: Iterable<string>,
  { archived, now }: { archived: boolean; now: string },
): ReviewIssue {
  return parsedReview({
    id: uniqueSlug(`${story.id}-review`, takenIds),
    title: story.title,
    story: story.id,
    ...reviewShell(projectId, issues, now, archived),
  });
}

/** `owner/repo#N`, case-folded, so two spellings of one pull request URL compare equal. */
export function pullRequestKey(url: string): string | undefined {
  try {
    const parsed = parsePrUrl(url);
    return `${parsed.owner.toLowerCase()}/${parsed.repo.toLowerCase()}#${parsed.number}`;
  } catch {
    return undefined;
  }
}

/** The Story in this Project whose `prUrl` is this pull request. */
export function storyForPullRequest(
  projectId: string,
  pr: Pick<ReviewPrSource, "url">,
  issues: Issue[],
): Story | undefined {
  const key = pullRequestKey(pr.url);
  if (!key) return undefined;
  const inProject = subtreeIds(issues, projectId);
  return issues.find((issue): issue is Story => {
    if (issue.kind !== "story" || !issue.prUrl || !inProject.has(issue.id)) return false;
    return pullRequestKey(issue.prUrl) === key;
  });
}

function reviewCoversPullRequest(
  review: ReviewIssue,
  pr: ReviewPrSource,
  storyId: string | undefined,
): boolean {
  if (storyId && review.story === storyId) return true;
  const key = pullRequestKey(pr.url);
  return key !== undefined && review.pr !== undefined && pullRequestKey(review.pr.url) === key;
}

function openReviewCovering(
  projectId: string,
  pr: ReviewPrSource,
  storyId: string | undefined,
  issues: readonly Issue[],
): ReviewIssue | undefined {
  return issues.find(
    (issue): issue is ReviewIssue =>
      issue.kind === "review" &&
      issue.partOf === projectId &&
      !issue.archived &&
      reviewCoversPullRequest(issue, pr, storyId),
  );
}

function commitNewReview(
  review: ReviewIssue,
  issues: Issue[],
): { created: true; review: ReviewRecordView } {
  const graph = [...issues, review];
  const problems = problemsFor(review.id, graph);
  if (problems.length > 0) {
    throw new IssueError("validation", problems.map((p) => p.message).join("; "));
  }
  commitIssueBatch([{ issue: review }], []);
  return { created: true, review: toView(review, graph) };
}

function attachPrSource(
  review: ReviewIssue,
  pr: ReviewPrSource | undefined,
  issues: Issue[],
): { created: false; review: ReviewRecordView } {
  // A Story review reads the Story's pull request and does not store one of its own.
  if (!pr || review.pr || review.story) return { created: false, review: toView(review, issues) };
  const next: ReviewIssue = { ...review, pr, updatedAt: new Date().toISOString() };
  const issue = parsedReview(next);
  commitIssueBatch([{ issue }], []);
  const graph = issues.map((item) => (item.id === issue.id ? issue : item));
  return { created: false, review: toView(issue, graph) };
}

function startReview(
  projectId: string,
  storyId: string,
): Promise<{ created: true; review: ReviewRecordView }> {
  return serialize(() => {
    ensureMigrations();
    const { issues } = readAll();
    const story = requireStoryInProject(projectId, storyId, issues);
    const existing = reviewOfStory(projectId, storyId, issues);
    if (existing) {
      throw new IssueError(
        "conflict",
        `story "${storyId}" already has review "${existing.id}"`,
      );
    }
    refuseSupersededWorkRoot(story.partOf, derive(issues).byId);
    assertStoryHasTaskCommits(storyId);
    const review = buildReviewIssue(
      story,
      projectId,
      issues,
      idsOccupyingStore(issues.map((issue) => issue.id)),
      { archived: false, now: new Date().toISOString() },
    );
    return commitNewReview(review, issues);
  });
}

type OpenedReview = { created: boolean; review: ReviewRecordView };

/** The review a pull request already has, or a new one under the Story linking it. */
function openCoveredPullRequest(
  projectId: string,
  resolved: ResolvedReviewPr,
  issues: Issue[],
): OpenedReview | undefined {
  const story = storyForPullRequest(projectId, resolved.pr, issues);
  const open = openReviewCovering(projectId, resolved.pr, story?.id, issues);
  if (open) {
    if (open.story) return { created: false, review: toView(open, issues) };
    return attachPrSource(open, resolved.pr, issues);
  }
  if (!story) return undefined;
  const existing = storedReviewForStory(story.id, issues);
  if (existing && existing.partOf === projectId) {
    return { created: false, review: toView(existing, issues) };
  }
  refuseSupersededWorkRoot(story.partOf, derive(issues).byId);
  const review = buildReviewIssue(
    story,
    projectId,
    issues,
    idsOccupyingStore(issues.map((issue) => issue.id)),
    { archived: false, now: new Date().toISOString() },
  );
  return commitNewReview(review, issues);
}

type OpenedPullRequestEffort = {
  effortId: string;
  storyId: string;
  review: ReviewRecordView;
};

/**
 * Write the Effort for a pull request no Story covers, with the Review under
 * its Story. The Story worktree is the caller's next step.
 */
function openPullRequestEffort(
  projectId: string,
  resolved: ResolvedReviewPr,
  commits: readonly BranchCommit[],
  issues: Issue[],
): OpenedPullRequestEffort {
  assertGuestAllowsOutwardEffect(GUEST_REFUSED_WORKTREE_CREATE);
  const now = new Date().toISOString();
  const records = pullRequestEffortRecords(projectId, resolved, commits, issues, now);
  const { effort, root, story, tasks } = records;
  const prospective = [...issues, root, story, ...tasks];
  const review = buildReviewIssue(
    story,
    projectId,
    prospective,
    idsOccupyingStore([...prospective.map((issue) => issue.id), effort.id]),
    { archived: false, now },
  );
  commitPullRequestEffort(records, review, issues);
  return {
    effortId: effort.id,
    storyId: story.id,
    review: toView(review, [...prospective, review]),
  };
}

async function openResolvedPullRequest(
  projectId: string,
  resolved: ResolvedReviewPr,
): Promise<OpenedReview> {
  const commits = await listPullRequestCommits(
    requireProjectWorkspace(projectId),
    resolved.pr,
  );
  const opened = await serialize(() => {
    ensureMigrations();
    const { issues } = readAll();
    const covered = openCoveredPullRequest(projectId, resolved, issues);
    if (covered) return { kind: "covered" as const, covered };
    return {
      kind: "effort" as const,
      effort: openPullRequestEffort(projectId, resolved, commits, issues),
    };
  });
  if (opened.kind === "covered") return opened.covered;
  const { effortId, storyId, review } = opened.effort;
  try {
    await createPullRequestStoryWorktree(storyId, resolved.pr.headSha);
  } catch (err) {
    throw errorAfterCommit(
      err,
      `review "${review.id}" opened in effort "${effortId}" without a Story worktree`,
    );
  }
  return { created: true, review };
}

function openReviewForStory(
  projectId: string,
  storyId: string,
): Promise<{ created: true; review: ReviewRecordView }> {
  return startReview(projectId, storyId);
}

/**
 * Start a review of a Story, or of a pull request.
 * A Story that already has a review is refused. A pull request that already
 * has one is returned. A new review of a Story on a superseded work root is
 * refused.
 */
export async function openOrCreateReview(
  projectId: string,
  body: unknown,
): Promise<{ created: boolean; review: ReviewRecordView; source: "pr" | "story" }> {
  const parsed = parseOpenReviewBody(body);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  const id = requireProject(projectId);
  if ("pr" in parsed.body) {
    const opened = await openResolvedPullRequest(id, await resolveReviewPr(id, parsed.body.pr));
    return { ...opened, source: "pr" };
  }
  const opened = await openReviewForStory(id, parsed.body.story);
  return { ...opened, source: "story" };
}

/**
 * Start a review of a Story. Refuses when that Story already has one or its
 * work root is superseded.
 */
export function startStoryReview(
  storyId: string,
): Promise<{ created: true; review: ReviewRecordView }> {
  const projectId = ancestorChain(storyId, readAll().issues)[0]!.id;
  return openReviewForStory(projectId, storyId);
}

/** Open the one Review under a Story. A second open is refused. */
export async function openStoryReview(storyId: string): Promise<{ reviewId: string }> {
  const opened = await startStoryReview(storyId);
  return { reviewId: opened.review.id };
}

async function setReviewArchived(
  projectId: string,
  reviewId: string,
  archived: boolean,
): Promise<ReviewRecordView> {
  requireReview(requireProject(projectId), reviewId, readAll().issues);
  await update(reviewId, { archived });
  return readReviewView(projectId, reviewId);
}

export async function archiveReview(
  projectId: string,
  reviewId: string,
): Promise<ReviewRecordView> {
  await setReviewArchived(projectId, reviewId, true);
  await attemptReviewWorktreeRemoval(reviewId);
  return readReviewView(projectId, reviewId);
}

export async function reopenReview(
  projectId: string,
  reviewId: string,
): Promise<ReviewRecordView> {
  await setReviewArchived(projectId, reviewId, false);
  if (reviewKeepsOwnWorktree(reviewId)) await ensureReviewWorktree(reviewId);
  return readReviewView(projectId, reviewId);
}

/**
 * Replace a review issue under the store lock.
 * `mutate` returns the same object to leave the file untouched.
 */
export function updateStoredReview(
  projectId: string,
  reviewId: string,
  mutate: (
    current: ReviewIssue,
    view: ReviewRecordView,
    issues: Issue[],
  ) => ReviewIssue,
  issues?: Issue[],
): ReviewRecordView {
  assertStoreWritable();
  return withIssuesStoreLock(() => {
    const id = requireProject(projectId);
    const fresh = readAll().issues;
    const review = requireReview(id, reviewId, fresh);
    const graph = issues ?? fresh;
    const byId = new Map(graph.map((issue) => [issue.id, issue]));
    const view = toView(review, graph, byId);
    const next = mutate(review, view, graph);
    if (next === review) return view;
    const parsed = parseIssue(next);
    if (!parsed.ok) throw new IssueError("validation", parsed.message);
    commitIssueBatch([{ issue: parsed.issue }], []);
    return toView(next, graph, byId);
  });
}

/** Drop read-model fields so a view submission can be written back. */
function storedSubmission(submission: ReviewSubmission): ReviewSubmission {
  const { round: _round, openThreadIds: _openThreadIds, ...stored } =
    submission as ReviewSubmission & { round?: number; openThreadIds?: string[] };
  return stored;
}

/** Replace one submission under the store lock with `patch` of its stored copy. */
export function patchStoredSubmission(
  projectId: string,
  reviewId: string,
  submissionId: string,
  patch: (stored: ReviewSubmission) => ReviewSubmission,
): ReviewRecordView {
  return updateStoredReview(projectId, reviewId, (current) => {
    const index = current.submissions.findIndex((item) => item.id === submissionId);
    if (index < 0) {
      throw new IssueError("not_found", `unknown submission "${submissionId}"`);
    }
    const submissions = current.submissions.slice();
    submissions[index] = storedSubmission(patch(current.submissions[index]!));
    return { ...current, updatedAt: new Date().toISOString(), submissions };
  });
}
