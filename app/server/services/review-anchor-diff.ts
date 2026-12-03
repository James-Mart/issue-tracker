import { anchorOutsideDiffReason } from "@/features/reviews/lib/review-github-post";
import { isLineAnchor, type CommentAnchor } from "../schemas.js";
import type { ReviewIssue } from "../schemas/review.js";
import { IssueError } from "./errors.js";
import { readReviewDiffFileHunks } from "./review-diff.js";

/**
 * The anchor as GitHub would place it on the review's pull request: its file
 * by post-image path, refused when the lines fall outside one hunk.
 */
export async function placeAnchorInReviewDiff(
  review: Pick<ReviewIssue, "id" | "partOf">,
  anchor: CommentAnchor,
): Promise<{ githubPath: string }> {
  const line = isLineAnchor(anchor) ? anchor : undefined;
  const file = await readReviewDiffFileHunks(
    review.partOf,
    review.id,
    anchor.commitSha,
    anchor.path,
    line?.side,
  );
  const reason = anchorOutsideDiffReason(anchor.path, line, file?.hunks ?? null);
  if (reason !== undefined || !file) {
    throw new IssueError("validation", reason ?? `${anchor.path} is not changed in this review`);
  }
  return { githubPath: file.path };
}
