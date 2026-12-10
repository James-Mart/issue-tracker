import type { CommitSyncCheck, OutlineDraftOwner } from "../schemas.js";
import type { OutlineCheck } from "../schemas/review.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { requireEffortDirectory } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { readAll, serialize } from "./issues.js";
import { rewriteOutlineDraftBody } from "./outline-draft.js";
import { readOutlineDraft, writeOutlineDraft } from "./outline-draft-store.js";
import { recordOutlineCheckVerdict } from "./review-outline-check.js";
import {
  recordCommitSyncOutlineCheckNotNow,
  recordCommitSyncOutlineCheckYes,
} from "./story-commit-sync-check.js";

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
 * a Story-owned draft takes the same write as `issue story outline-check`,
 * where `sessions` lets Yes start the reconciler right away.
 */
export async function settleOutlineDraft(
  outlineId: string,
  verdict: "yes" | "not-now",
  sessions?: ConversationMessageSessions,
): Promise<OutlineCheck | CommitSyncCheck> {
  requireEffortDirectory(outlineId);
  const draft = readOutlineDraft(outlineId);
  if (!draft) {
    throw new IssueError("validation", `outline "${outlineId}" has no pending draft`);
  }
  if (!("story" in draft)) {
    return recordOutlineCheckVerdict(draft.review, draft.submission, verdict);
  }
  return verdict === "yes"
    ? recordCommitSyncOutlineCheckYes(draft.story, sessions)
    : recordCommitSyncOutlineCheckNotNow(draft.story);
}
