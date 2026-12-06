import { parsePrUrl, runGh } from "./delivery.js";
import { IssueError } from "./errors.js";
import {
  assertGuestAllowsOutwardEffect,
  GUEST_REFUSED_MERGE,
} from "./guest-outward-effects.js";
import { update } from "./issues.js";
import { refreshRecordedPrFacts } from "./pr-facts-read.js";
import { resolveStoryProjectWorkspace } from "./story-delivery-workspace.js";
import { refuseStoryRemotePrBlocked } from "./unpushed-commits.js";

export type MergeStoryOptions = {
  auto?: boolean;
  matchHeadCommit?: string;
};

/**
 * Merge a Story's GitHub PR via `gh pr merge --merge`. Refused while the
 * Story's work root is superseded.
 */
export async function mergeStory(
  id: string,
  opts: MergeStoryOptions = {},
): Promise<void> {
  assertGuestAllowsOutwardEffect(GUEST_REFUSED_MERGE);

  const {
    story,
    validated: { owner, repo, number },
    projectId,
    workspace,
    issues,
    byId,
    storiesById,
  } = resolveStoryProjectWorkspace(id, "merge", (issue) => {
    if (!issue.prUrl) {
      throw new IssueError("validation", `story "${id}" has no prUrl`);
    }
    return parsePrUrl(issue.prUrl);
  });
  await refuseStoryRemotePrBlocked(story, issues, {
    byId,
    storiesById,
    workspace,
  });

  const args = [
    "pr",
    "merge",
    String(number),
    "--merge",
    "-R",
    `${owner}/${repo}`,
  ];
  if (opts.auto) args.push("--auto");
  if (opts.matchHeadCommit) {
    args.push("--match-head-commit", opts.matchHeadCommit);
  }

  await runGh(args, workspace);
  await update(id, { merged: true });
  await refreshRecordedPrFacts(projectId);
}
