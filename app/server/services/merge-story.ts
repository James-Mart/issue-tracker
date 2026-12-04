import { storyVerbKindRefusal } from "../kind.js";
import { indexIssues } from "../resolve-merge-base.js";
import { parsePrUrl, runGh } from "./delivery.js";
import { assertIssueNotEffort } from "./effort-store.js";
import { IssueError, refuseConflict } from "./errors.js";
import {
  assertGuestAllowsOutwardEffect,
  GUEST_REFUSED_MERGE,
} from "./guest-outward-effects.js";
import { readAll, update } from "./issues.js";
import { refreshRecordedPrFacts } from "./pr-facts-read.js";
import { projectContaining } from "./subtree.js";
import {
  deriveStoryUnpushedCommits,
  UnpushedWorkspaceCache,
  unpushedCommitsRefusalMessage,
} from "./unpushed-commits.js";

export type MergeStoryOptions = {
  auto?: boolean;
  matchHeadCommit?: string;
};

/** Merge a Story's GitHub PR via `gh pr merge --merge`. */
export async function mergeStory(
  id: string,
  opts: MergeStoryOptions = {},
): Promise<void> {
  assertGuestAllowsOutwardEffect(GUEST_REFUSED_MERGE);
  assertIssueNotEffort(id);

  const { issues, problems } = readAll();
  const { byId, storiesById } = indexIssues(issues);
  const issue = byId.get(id);
  if (!issue) {
    const problem = problems.find((entry) => entry.id === id);
    if (problem) {
      throw new IssueError("validation", problem.message);
    }
    throw new IssueError("not_found", `unknown issue "${id}"`);
  }
  if (issue.kind !== "story") {
    throw new IssueError(
      "validation",
      storyVerbKindRefusal("merge", issue.kind, id),
    );
  }
  if (!issue.prUrl) {
    throw new IssueError("validation", `story "${id}" has no prUrl`);
  }

  const { owner, repo, number } = parsePrUrl(issue.prUrl);
  const projectId = projectContaining(issue, byId);
  const project = projectId ? byId.get(projectId) : undefined;
  if (project?.kind !== "project") {
    throw new IssueError("validation", `story "${id}" has no containing Project`);
  }
  const workspace = project.workspace;
  if (!workspace) {
    throw new IssueError("validation", "Project workspace is not set");
  }

  const cache = new UnpushedWorkspaceCache();
  const { unpushedCommitCount } = await deriveStoryUnpushedCommits(issue, issues, {
    byId,
    storiesById,
    workspace,
    cache,
  });
  if (unpushedCommitCount > 0) {
    refuseConflict(
      "unpushed-commits",
      unpushedCommitsRefusalMessage(unpushedCommitCount),
      { unpushedCommitCount },
    );
  }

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
  await refreshRecordedPrFacts(project.id);
}
