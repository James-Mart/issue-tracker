import { z } from "zod";
import { indexIssues } from "../resolve-merge-base.js";
import type { ReviewIssue, ReviewPrSource } from "../schemas/review.js";
import type { AgentSessions } from "./agent-sessions.js";
import {
  CODE_REVIEWER_ROLE,
  isCodeReviewLaunching,
  trackCodeReviewLaunch,
  trackCodeReviewStart,
} from "./code-review-runs.js";
import {
  appendErrorEvent,
  createConversation,
  startConversationPrompt,
} from "./conversations.js";
import { runGh } from "./delivery.js";
import { derive } from "./derive.js";
import { IssueError } from "./errors.js";
import { readAll, readReviewOrThrow } from "./issues.js";
import { requireProject } from "./require-project.js";
import { hasRunningCodeReviewConversation } from "./review-agent-runs.js";
import { loadReviewChangeSpan } from "./review-diff.js";
import { liveReviewWorktreePath } from "./review-worktree.js";
import { loadRoleModelPin } from "./role-bodies.js";
import { refuseSupersededWorkRoot } from "./superseded-work-root.js";

const pullRequestIntentSchema = z.object({ title: z.string(), body: z.string() });

/** What the pull request says it does, for a review that names no Story. */
async function pullRequestIntent(pr: ReviewPrSource, checkout: string): Promise<string> {
  const stdout = await runGh(["pr", "view", pr.url, "--json", "title,body"], checkout);
  const { title, body } = pullRequestIntentSchema.parse(JSON.parse(stdout));
  return [
    `Pull request: ${pr.url}`,
    `Pull request title: ${title}`,
    "Pull request description:",
    body.trim() || "(empty)",
  ].join("\n");
}

function assertNoCodeReviewInFlight(reviewId: string): void {
  if (isCodeReviewLaunching(reviewId) || hasRunningCodeReviewConversation(reviewId)) {
    throw new IssueError(
      "conflict",
      `review "${reviewId}" already has a code reviewer run in flight`,
    );
  }
}

async function requireLaunchableReview(
  projectId: string,
  reviewId: string,
): Promise<{ review: ReviewIssue; checkout: string; allRange: string }> {
  const { issues } = readAll();
  const review = readReviewOrThrow(reviewId);
  if (review.partOf !== projectId) {
    throw new IssueError(
      "validation",
      `review "${reviewId}" belongs to project "${review.partOf}"`,
    );
  }
  if (review.archived) {
    throw new IssueError("validation", `review "${reviewId}" is archived`);
  }
  if (review.story) {
    const story = indexIssues(issues).storiesById.get(review.story);
    if (!story) throw new IssueError("not_found", `unknown story "${review.story}"`);
    refuseSupersededWorkRoot(story.partOf, derive(issues).byId);
  }
  assertNoCodeReviewInFlight(reviewId);
  const checkout = liveReviewWorktreePath(review, issues);
  if (!review.story && !review.pr) {
    throw new IssueError("validation", `review "${review.id}" has no source`);
  }
  const span = await loadReviewChangeSpan(projectId, review.id, issues);
  if (span.state === "empty") {
    throw new IssueError("validation", `review "${review.id}" has no diff to review`);
  }
  // Re-check after awaiting git so two concurrent launches cannot both enter tracking.
  assertNoCodeReviewInFlight(reviewId);
  return { review, checkout, allRange: span.allRange };
}

async function codeReviewPrompt(
  review: ReviewIssue,
  checkout: string,
  allRange: string,
): Promise<string> {
  const intent = review.story
    ? `Story: \`${review.story}\`. Its description and its Tasks state the intent.`
    : await pullRequestIntent(review.pr!, checkout);
  return [
    `Review: \`${review.id}\`.`,
    `Diff: \`${allRange}\`, the whole diff the review's Diff tab shows.`,
    `Checkout: \`${checkout}\`.`,
    intent,
  ].join("\n");
}

/**
 * Start one code reviewer run over the review's whole diff, in its live
 * checkout. Refuses when the review is archived, its Story's work root is
 * superseded, it already has a run in flight, it has no live checkout, or it
 * has an empty diff. The run reads as running from
 * here until its first turn is live; a start that fails leaves the run failed.
 */
export async function launchCodeReview(
  projectId: string,
  reviewId: string,
  sessions: AgentSessions,
): Promise<void> {
  const project = requireProject(projectId);
  const { review, checkout, allRange } = await requireLaunchableReview(project, reviewId);
  await trackCodeReviewLaunch(reviewId, async () => {
    const prompt = await codeReviewPrompt(review, checkout, allRange);
    const meta = await createConversation({
      title: "Code review",
      projectId: project,
      model: loadRoleModelPin(CODE_REVIEWER_ROLE),
      issueId: reviewId,
      channel: "review",
      role: CODE_REVIEWER_ROLE,
      message: prompt,
    });
    await trackCodeReviewStart(meta.id, async () => {
      try {
        await startConversationPrompt(meta.id, prompt, sessions, { persistPrompt: false });
      } catch (err) {
        console.error(`code reviewer start failed for ${meta.id}:`, err);
        await appendErrorEvent(meta.id, err instanceof Error ? err.message : String(err));
      }
    });
  });
}
