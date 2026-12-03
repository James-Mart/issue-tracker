import { request, requestConditional } from "@/lib/api/client";
import { ApiError } from "@/lib/api/errors";
import type {
  GitHubReviewBody,
  GitHubReviewResult,
  ReviewAgentRun,
  ReviewCandidates,
  ReviewCommits,
  ReviewDiff,
  ReviewProgress,
  ReviewRecordView,
  ReviewRuntimeLog,
  ReviewRuntimeStatus,
  ReviewView,
  SetReviewMarkBody,
  SetStandardsProposalBody,
  SubmitReviewBody,
} from "@server/schemas";

/** Empty-search size for the new-review picker. */
const NEW_REVIEW_PICKER_LIMIT = 5;

export function reviewsUrl(projectId: string, storyId?: string): string {
  const path = `/api/projects/${encodeURIComponent(projectId)}/reviews`;
  if (storyId === undefined) return path;
  return `${path}?${new URLSearchParams({ storyId })}`;
}

export function reviewUrl(projectId: string, reviewId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/reviews/${encodeURIComponent(reviewId)}`;
}

export function reviewCandidatesUrl(projectId: string, query: string): string {
  const params = new URLSearchParams();
  if (query === "") params.set("limit", String(NEW_REVIEW_PICKER_LIMIT));
  else params.set("query", query);
  return `/api/projects/${encodeURIComponent(projectId)}/review-candidates?${params}`;
}

export function fetchReviewCandidates(
  projectId: string,
  query: string,
): Promise<ReviewCandidates> {
  return request<ReviewCandidates>(reviewCandidatesUrl(projectId, query));
}

export function fetchReviews(
  projectId: string,
  storyId?: string,
): Promise<{ reviews: ReviewRecordView[] }> {
  return request<{ reviews: ReviewRecordView[] }>(reviewsUrl(projectId, storyId));
}

export function reviewProgressUrl(projectId: string, reviewId: string): string {
  return `${reviewUrl(projectId, reviewId)}/progress`;
}

export function fetchReviewProgress(
  projectId: string,
  reviewId: string,
): Promise<ReviewProgress> {
  return request<ReviewProgress>(reviewProgressUrl(projectId, reviewId));
}

export function fetchReviewAgentRuns(
  projectId: string,
  reviewId: string,
): Promise<{ runs: ReviewAgentRun[] }> {
  return request<{ runs: ReviewAgentRun[] }>(
    `${reviewUrl(projectId, reviewId)}/agent-runs`,
  );
}

export function fetchReview(
  projectId: string,
  reviewId: string,
  options?: { refreshHead?: boolean },
): Promise<ReviewView> {
  const path = reviewUrl(projectId, reviewId);
  if (!options?.refreshHead) return request<ReviewView>(path);
  return request<ReviewView>(`${path}?refreshHead=1`);
}

export function reviewCommitsUrl(projectId: string, storyId: string): string {
  const params = new URLSearchParams({ storyId });
  return `${reviewsUrl(projectId)}/commits?${params}`;
}

export function reviewDiffUrl(
  projectId: string,
  storyId: string,
  scope: string,
): string {
  const params = new URLSearchParams({ storyId, scope });
  return `${reviewsUrl(projectId)}/diff?${params}`;
}

const commitsPollCache = new Map<string, { etag: string; body: ReviewCommits }>();

export async function fetchReviewCommits(
  projectId: string,
  storyId: string,
): Promise<ReviewCommits> {
  const url = reviewCommitsUrl(projectId, storyId);
  const prior = commitsPollCache.get(url);
  const { body, etag } = await requestConditional<ReviewCommits>(url, prior);
  if (!etag) {
    throw new ApiError("commits poll response missing ETag", 200);
  }
  commitsPollCache.set(url, { etag, body });
  return body;
}

export function fetchReviewDiff(
  projectId: string,
  storyId: string,
  scope: string,
): Promise<ReviewDiff> {
  return request<ReviewDiff>(reviewDiffUrl(projectId, storyId, scope));
}

export function fetchReviewRecordCommits(
  projectId: string,
  reviewId: string,
): Promise<ReviewCommits> {
  return request<ReviewCommits>(`${reviewUrl(projectId, reviewId)}/commits`);
}

export function fetchReviewRecordDiff(
  projectId: string,
  reviewId: string,
  scope: string,
): Promise<ReviewDiff> {
  const params = new URLSearchParams({ scope });
  return request<ReviewDiff>(`${reviewUrl(projectId, reviewId)}/diff?${params}`);
}

export type OpenedReview = { reviewId: string; created: boolean };

export function postOpenReviewFromPr(
  projectId: string,
  pr: string,
): Promise<OpenedReview> {
  return request<OpenedReview>(reviewsUrl(projectId), {
    method: "POST",
    body: { pr },
  });
}

export function postOpenReview(
  projectId: string,
  storyId: string,
): Promise<ReviewView> {
  return request<ReviewView>(reviewsUrl(projectId), {
    method: "POST",
    body: { story: storyId },
  });
}

export function postSyncReviewWorktree(
  projectId: string,
  reviewId: string,
): Promise<ReviewView> {
  return request<ReviewView>(`${reviewUrl(projectId, reviewId)}/worktree/sync`, {
    method: "POST",
  });
}

export function postCodeReview(
  projectId: string,
  reviewId: string,
): Promise<ReviewView> {
  return request<ReviewView>(`${reviewUrl(projectId, reviewId)}/code-review`, {
    method: "POST",
  });
}

export function postArchiveReview(
  projectId: string,
  reviewId: string,
): Promise<ReviewView> {
  return request<ReviewView>(`${reviewUrl(projectId, reviewId)}/archive`, {
    method: "POST",
  });
}

export function postReopenReview(
  projectId: string,
  reviewId: string,
): Promise<ReviewView> {
  return request<ReviewView>(`${reviewUrl(projectId, reviewId)}/reopen`, {
    method: "POST",
  });
}

export function postSubmitReview(
  projectId: string,
  reviewId: string,
  body: SubmitReviewBody,
): Promise<ReviewView> {
  return request<ReviewView>(`${reviewUrl(projectId, reviewId)}/submissions`, {
    method: "POST",
    body,
  });
}

export function postRetryOpenReviewSubmissions(
  projectId: string,
  reviewId: string,
): Promise<ReviewView> {
  return request<ReviewView>(`${reviewUrl(projectId, reviewId)}/submissions/retry`, {
    method: "POST",
    body: {},
  });
}

function standardsUrl(projectId: string, reviewId: string, submissionId: string): string {
  return `${reviewUrl(projectId, reviewId)}/submissions/${encodeURIComponent(submissionId)}/standards`;
}

export function patchStandardsProposal(
  projectId: string,
  reviewId: string,
  submissionId: string,
  proposalId: string,
  body: SetStandardsProposalBody,
): Promise<ReviewView> {
  return request<ReviewView>(
    `${standardsUrl(projectId, reviewId, submissionId)}/proposals/${encodeURIComponent(proposalId)}`,
    { method: "PATCH", body },
  );
}

export function postSubmitStandardsGroup(
  projectId: string,
  reviewId: string,
  submissionId: string,
): Promise<ReviewView> {
  return request<ReviewView>(`${standardsUrl(projectId, reviewId, submissionId)}/submit`, {
    method: "POST",
    body: {},
  });
}

export function postRetryStandardsAssessment(
  projectId: string,
  reviewId: string,
  submissionId: string,
): Promise<ReviewView> {
  return request<ReviewView>(`${standardsUrl(projectId, reviewId, submissionId)}/retry`, {
    method: "POST",
    body: {},
  });
}

export function putReviewMark(
  projectId: string,
  reviewId: string,
  body: SetReviewMarkBody,
): Promise<ReviewView> {
  return request<ReviewView>(`${reviewUrl(projectId, reviewId)}/marks`, {
    method: "PUT",
    body,
  });
}

export function reviewRuntimeUrl(reviewId: string): string {
  return `/api/reviews/${encodeURIComponent(reviewId)}/runtime`;
}

export function fetchReviewRuntime(reviewId: string): Promise<ReviewRuntimeStatus> {
  return request<ReviewRuntimeStatus>(reviewRuntimeUrl(reviewId));
}

export function fetchReviewRuntimeLog(reviewId: string): Promise<ReviewRuntimeLog> {
  return request<ReviewRuntimeLog>(`${reviewRuntimeUrl(reviewId)}/log`);
}

export function postReviewRuntime(reviewId: string): Promise<ReviewRuntimeStatus> {
  return request<ReviewRuntimeStatus>(reviewRuntimeUrl(reviewId), { method: "POST" });
}

export function deleteReviewRuntime(reviewId: string): Promise<ReviewRuntimeStatus> {
  return request<ReviewRuntimeStatus>(reviewRuntimeUrl(reviewId), { method: "DELETE" });
}

/** Post the included threads to the review's pull request as the human's GitHub login. */
export function postGitHubReview(
  projectId: string,
  reviewId: string,
  body: GitHubReviewBody,
): Promise<GitHubReviewResult> {
  return request<GitHubReviewResult>(`${reviewUrl(projectId, reviewId)}/github-review`, {
    method: "POST",
    body,
  });
}
