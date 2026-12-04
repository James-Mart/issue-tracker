import { existsSync } from "node:fs";
import { storyVerbKindRefusal } from "../kind.js";
import { indexIssues } from "../resolve-merge-base.js";
import { assertIssueNotEffort } from "./effort-store.js";
import { assertEmptyRequestBody } from "./empty-request-body.js";
import { IssueError, refuseConflict } from "./errors.js";
import { pushBranchToOrigin } from "./git-write.js";
import {
  assertGuestAllowsOutwardEffect,
  GUEST_REFUSED_PUSH,
} from "./guest-outward-effects.js";
import { readAll } from "./issues.js";
import { refreshRecordedPrFacts } from "./pr-facts-read.js";
import { projectContaining } from "./subtree.js";
import {
  deriveStoryUnpushedCommits,
  UnpushedWorkspaceCache,
} from "./unpushed-commits.js";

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
function remoteBranchDiverged(errorMessage: string): boolean {
  return /\(non-fast-forward\)|\(fetch first\)|\bnon-fast-forward\b/i.test(
    errorMessage,
  );
}

// `deriveStoryUnpushedCommits` treats missing workspace, branch, or `origin`
// as zero unpushed commits; push refuses them loudly with validation errors.
async function assertPushWorkspaceReady(
  workspace: string,
  branchName: string,
  cache: UnpushedWorkspaceCache,
): Promise<void> {
  if (!existsSync(workspace)) {
    throw new IssueError(
      "validation",
      `Project workspace "${workspace}" does not exist`,
    );
  }
  if (!(await cache.refExists(workspace, `refs/heads/${branchName}`))) {
    throw new IssueError(
      "validation",
      `local branch "${branchName}" does not exist in Project workspace`,
    );
  }
  if (!(await cache.hasOrigin(workspace))) {
    throw new IssueError(
      "validation",
      `Project workspace has no configured "origin" remote`,
    );
  }
}

/** Push a Story's local branch to `origin` (`git push -u origin <branchName>`). */
export async function pushStory(storyId: string): Promise<PushStoryResult> {
  assertGuestAllowsOutwardEffect(GUEST_REFUSED_PUSH);
  assertIssueNotEffort(storyId);

  const { issues, problems } = readAll();
  const { byId, storiesById } = indexIssues(issues);
  const issue = byId.get(storyId);
  if (!issue) {
    const problem = problems.find((p) => p.id === storyId);
    if (problem) {
      throw new IssueError("validation", problem.message);
    }
    throw new IssueError("not_found", `unknown issue "${storyId}"`);
  }
  if (issue.kind !== "story") {
    throw new IssueError(
      "validation",
      storyVerbKindRefusal("push", issue.kind, storyId),
    );
  }
  if (issue.merged) {
    throw new IssueError("validation", `story "${storyId}" is already merged`);
  }
  if (!issue.branchName) {
    throw new IssueError("validation", `story "${storyId}" has no branchName`);
  }

  const projectId = projectContaining(issue, byId);
  const project = projectId ? byId.get(projectId) : undefined;
  if (project?.kind !== "project") {
    throw new IssueError(
      "validation",
      `story "${storyId}" has no containing Project`,
    );
  }
  const workspace = project.workspace;
  if (!workspace) {
    throw new IssueError("validation", "Project workspace is not set");
  }

  const branchName = issue.branchName;
  const cache = new UnpushedWorkspaceCache();
  await assertPushWorkspaceReady(workspace, branchName, cache);

  const { unpushedCommitCount, pushBlockedByStoryId } =
    await deriveStoryUnpushedCommits(issue, issues, {
      byId,
      storiesById,
      workspace,
      cache,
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

  if (issue.prUrl) {
    await refreshRecordedPrFacts(project.id);
  }

  return {
    storyId,
    branchName,
    pushedCommitCount: unpushedCommitCount,
  };
}
