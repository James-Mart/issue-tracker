import { requireGitHubPullRequestUrl, runGh } from "./delivery.js";
import { IssueError } from "./errors.js";
import {
  assertGuestAllowsOutwardEffect,
  GUEST_REFUSED_OPEN_PULL_REQUEST,
} from "./guest-outward-effects.js";
import { update } from "./issues.js";
import { resolveStoryProjectWorkspace } from "./story-delivery-workspace.js";
import { refuseStoryRemotePrBlocked } from "./unpushed-commits.js";

export interface OpenedPullRequest {
  prUrl: string;
}

/**
 * Open a draft pull request from the Story's branch against its merge base
 * and record the URL. Does not push: `gh pr create` pushes the current
 * branch unless `--head` is set.
 */
export async function openStoryPullRequest(
  id: string,
  description: string,
): Promise<OpenedPullRequest> {
  assertGuestAllowsOutwardEffect(GUEST_REFUSED_OPEN_PULL_REQUEST);

  const {
    story,
    validated: branchName,
    workspace,
    issues,
    byId,
    storiesById,
  } = resolveStoryProjectWorkspace(
    id,
    "pull-request",
    (issue) => {
      if (issue.prUrl) {
        throw new IssueError(
          "validation",
          `story "${id}" already has a pull request`,
        );
      }
      if (issue.merged) {
        throw new IssueError("validation", `story "${id}" is already merged`);
      }
      if (!issue.branchName) {
        throw new IssueError(
          "validation",
          `story "${id}" has no branchName`,
        );
      }
      return issue.branchName;
    },
    { kindRefusalAction: "opening a pull request" },
  );

  const derivedById = await refuseStoryRemotePrBlocked(story, issues, {
    byId,
    storiesById,
    workspace,
  });

  const mergeBase = derivedById[id]?.mergeBase;
  if (!mergeBase) {
    throw new IssueError("validation", `story "${id}" has no merge base`);
  }

  const stdout = await runGh(
    [
      "pr",
      "create",
      "--draft",
      "--base",
      mergeBase,
      "--head",
      branchName,
      "--title",
      story.title,
      "--body",
      description,
    ],
    workspace,
  );
  const prUrl = stdout.trim();
  requireGitHubPullRequestUrl(
    prUrl,
    `gh pr create did not return a pull request URL: ${prUrl || "(empty)"}`,
  );

  await update(id, { prUrl });
  return { prUrl };
}
