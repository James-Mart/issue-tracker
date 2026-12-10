import type { CommitSyncCheck, OutlineDraftOwner } from "../schemas.js";
import type { OutlineCheck } from "../schemas/review.js";
import { requireEffortDirectory } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { readAll, serialize } from "./issues.js";
import { rewriteOutlineDraftBody } from "./outline-draft.js";
import { readOutlineDraft, writeOutlineDraft } from "./outline-draft-store.js";
import { recordOutlineCheckVerdict } from "./review-outline-check.js";
import { recordCommitSyncOutlineCheckNotNow } from "./story-commit-sync-check.js";

/**
 * The outline-check gate's write. Opens a draft owned by the single outline
 * check in `checking` for this outline — a review submission's or a Story's
 * commit-sync check — or rewrites the open draft's text.
 */
export function setOutlineDraft(id: string, body: string): Promise<void> {
  return serialize(() => {
    requireEffortDirectory(id);
    if (readOutlineDraft(id)) {
      rewriteOutlineDraftBody(id, body);
      return;
    }
    writeOutlineDraft(id, { body, ...soleCheckingOwner(id) });
  });
}

/** The one outline check in `checking` that may open this outline's draft. */
function soleCheckingOwner(outlineId: string): OutlineDraftOwner {
  const owners: OutlineDraftOwner[] = [];
  for (const issue of readAll().issues) {
    if (issue.kind === "story") {
      const check = issue.commitSyncCheck;
      if (check?.outline === outlineId && check.status === "checking") {
        owners.push({ story: issue.id });
      }
      continue;
    }
    if (issue.kind !== "review") continue;
    for (const submission of issue.submissions) {
      const check = submission.outlineCheck;
      if (
        submission.status === "tasking" &&
        check?.outline === outlineId &&
        check.status === "checking"
      ) {
        owners.push({ review: issue.id, submission: submission.id });
      }
    }
  }
  if (owners.length > 1) {
    throw new IssueError(
      "conflict",
      `outline "${outlineId}" has more than one outline check that can open a draft`,
    );
  }
  const [owner] = owners;
  if (!owner) {
    throw new IssueError(
      "validation",
      `outline "${outlineId}" has no outline check that can open a draft`,
    );
  }
  return owner;
}

/**
 * Settle the pending draft's outline-check gate for whichever check owns it.
 * A review-owned draft takes the same write as `issue review outline-check`;
 * a Story-owned draft's `not-now` is `issue story outline-check not-now`.
 */
export async function settleOutlineDraft(
  outlineId: string,
  verdict: "yes" | "not-now",
): Promise<OutlineCheck | CommitSyncCheck> {
  requireEffortDirectory(outlineId);
  const draft = readOutlineDraft(outlineId);
  if (!draft) {
    throw new IssueError("validation", `outline "${outlineId}" has no pending draft`);
  }
  if (!("story" in draft)) {
    return recordOutlineCheckVerdict(draft.review, draft.submission, verdict);
  }
  if (verdict === "yes") {
    throw new IssueError(
      "validation",
      `outline "${outlineId}" draft is owned by story "${draft.story}"; approve is refused for a Story-owned draft`,
    );
  }
  return recordCommitSyncOutlineCheckNotNow(draft.story);
}
