import { existsSync } from "node:fs";
import { assertEmptyRequestBody } from "./empty-request-body.js";
import { IssueError, refuseConflict } from "./errors.js";
import { freshGitFacts, RequestGitFacts, resolveRef } from "./git-facts.js";
import { pushBranchToOrigin } from "./git-write.js";
import {
  assertGuestAllowsOutwardEffect,
  GUEST_REFUSED_PUSH,
} from "./guest-outward-effects.js";
import { refreshRecordedPrFacts } from "./pr-facts-read.js";
import { resolveStoryProjectWorkspace } from "./story-delivery-workspace.js";
import { refuseSupersededStoryWorkRoot } from "./superseded-work-root.js";
import { deriveStoryUnpushedCommits } from "./unpushed-commits.js";

export interface PushStoryResult {
  storyId: string;
  branchName: string;
  pushedCommitCount: number;
}

/** Body of `POST /api/issues/:id/push`. Any field is refused. */
export function assertEmptyPushBody(body: unknown): void {
  assertEmptyRequestBody(body, "invalid push body");
}

// Git prints `(non-fast-forward)` when the remote tip is already present
// locally and `(fetch first)` when the remote carries commits not yet fetched.
const REMOTE_BRANCH_DIVERGED =
  /\(non-fast-forward\)|\(fetch first\)|\bnon-fast-forward\b/i;

function remoteBranchDiverged(errorMessage: string): boolean {
  return REMOTE_BRANCH_DIVERGED.test(errorMessage);
}

// `deriveStoryUnpushedCommits` treats missing workspace, branch, or `origin`
// as zero unpushed commits; push refuses them loudly with validation errors.
async function assertPushWorkspaceReady(
  workspace: string,
  branchName: string,
  requestFacts: RequestGitFacts,
): Promise<void> {
  if (!existsSync(workspace)) {
    throw new IssueError(
      "validation",
      `Project workspace "${workspace}" does not exist`,
    );
  }
  const facts = await requestFacts.forWorkspace(workspace);
  const [snapshot, hasOrigin] = await Promise.all([
    facts.refSnapshot(),
    facts.hasOrigin(),
  ]);
  if (!resolveRef(snapshot, `refs/heads/${branchName}`)) {
    throw new IssueError(
      "validation",
      `local branch "${branchName}" does not exist in Project workspace`,
    );
  }
  if (!hasOrigin) {
    throw new IssueError(
      "validation",
      `Project workspace has no configured "origin" remote`,
    );
  }
}

/**
 * Push a Story's local branch to `origin` (`git push -u origin <branchName>`).
 * Refused while the Story's work root is superseded.
 */
export async function pushStory(storyId: string): Promise<PushStoryResult> {
  assertGuestAllowsOutwardEffect(GUEST_REFUSED_PUSH);

  const {
    story,
    validated: branchName,
    projectId,
    workspace,
    issues,
    byId,
    storiesById,
  } = resolveStoryProjectWorkspace(storyId, "push", (issue) => {
    if (issue.merged) {
      throw new IssueError(
        "validation",
        `story "${storyId}" is already merged`,
      );
    }
    if (!issue.branchName) {
      throw new IssueError(
        "validation",
        `story "${storyId}" has no branchName`,
      );
    }
    return issue.branchName;
  });

  refuseSupersededStoryWorkRoot(story, issues);

  const requestFacts = new RequestGitFacts(freshGitFacts);
  await assertPushWorkspaceReady(workspace, branchName, requestFacts);

  const { unpushedCommitCount, pushBlockedByStoryId } =
    await deriveStoryUnpushedCommits(story, issues, {
      byId,
      storiesById,
      workspace,
      requestFacts,
    });

  if (pushBlockedByStoryId) {
    refuseConflict(
      "push-ancestor-unpushed",
      `Push ${pushBlockedByStoryId} first`,
      { ancestorStoryId: pushBlockedByStoryId },
    );
  }

  try {
    await pushBranchToOrigin(workspace, branchName);
  } catch (err) {
    if (
      err instanceof IssueError &&
      err.code === "git-failed" &&
      remoteBranchDiverged(err.message)
    ) {
      refuseConflict(
        "push-diverged",
        `Remote branch "${branchName}" has diverged; reconcile locally (pull or rebase), then push again`,
      );
    }
    throw err;
  }

  if (story.prUrl) {
    await refreshRecordedPrFacts(projectId);
  }

  return {
    storyId,
    branchName,
    pushedCommitCount: unpushedCommitCount,
  };
}
