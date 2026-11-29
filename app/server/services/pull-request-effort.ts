import { parseIssue, type Issue } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import type { ReviewIssue } from "../schemas/review.js";
import type { ReviewPrSource } from "../schemas/review-state.js";
import type { PullRequestCommit } from "./change.js";
import { idsOccupyingStore, writeEffort } from "./effort-store.js";
import { parsedEffort } from "./efforts.js";
import { IssueError } from "./errors.js";
import { checkIntegrity } from "./integrity.js";
import { commitIssueBatch } from "./issues.js";
import type { ResolvedReviewPr } from "./review-pr.js";
import { uniqueSlug } from "./slug.js";
import type { RootIssue } from "./work-root-record.js";
import { stampedWorkRoot } from "./work-roots.js";

type Story = Extract<Issue, { kind: "story" }>;
type Task = Extract<Issue, { kind: "task" }>;

export type PullRequestEffortRecords = {
  effort: Effort;
  root: RootIssue;
  story: Story;
  tasks: Task[];
};

export function parsedOfKind<K extends Issue["kind"]>(
  kind: K,
  fields: Record<string, unknown>,
): Extract<Issue, { kind: K }> {
  const parsed = parseIssue({ ...fields, kind });
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  return parsed.issue as Extract<Issue, { kind: K }>;
}

/** The locked Story an outside pull request's work lives in, on its head branch. */
export function lockedPullRequestStory(
  pr: ReviewPrSource,
  fields: Record<string, unknown> & { id: string; partOf: string; title: string },
): Story {
  return parsedOfKind("story", { ...fields, branchName: pr.headRef, prUrl: pr.url, locked: true });
}

/**
 * Unwritten records for a pull request no Story covers: an Effort titled from
 * it, a work root on its base, one locked Story on its head branch with the
 * pull request linked, and one done Task per commit. Ids avoid every id in
 * `issues` and every Effort directory.
 */
export function pullRequestEffortRecords(
  projectId: string,
  resolved: ResolvedReviewPr,
  commits: readonly PullRequestCommit[],
  issues: Issue[],
  now: string,
): PullRequestEffortRecords {
  const { pr } = resolved;
  if (commits.length === 0) {
    throw new IssueError("validation", `pull request #${pr.number} has no commits`);
  }
  const taken = idsOccupyingStore(issues.map((issue) => issue.id));
  const claim = (name: string): string => {
    const id = uniqueSlug(name, taken);
    taken.add(id);
    return id;
  };

  const effort = parsedEffort({
    id: claim(resolved.title),
    title: resolved.title,
    partOf: projectId,
    mergeBase: pr.baseRef,
  });
  const root = stampedWorkRoot(effort, claim(`pr-${pr.number}`), issues, now);
  const story = lockedPullRequestStory(pr, {
    id: claim(pr.headRef),
    partOf: root.id,
    title: resolved.title,
    createdAt: now,
    updatedAt: now,
  });
  const tasks = commits.map((commit, order) =>
    parsedOfKind("task", {
      id: claim(commit.subject),
      partOf: story.id,
      title: commit.subject,
      status: "done",
      commits: [commit.sha],
      order,
      createdAt: now,
      updatedAt: now,
    }),
  );
  return { effort, root, story, tasks };
}

/**
 * Write the Effort, its work root, Story, and Tasks, and the Story's review.
 * Refuses, writing nothing, when any of them breaks integrity against `issues`.
 * Callers run this inside `serialize`.
 */
export function commitPullRequestEffort(
  { effort, root, story, tasks }: PullRequestEffortRecords,
  review: ReviewIssue,
  issues: Issue[],
): void {
  const written = [root, story, ...tasks, review];
  const writtenIds = new Set(written.map((issue) => issue.id));
  const problems = checkIntegrity([...issues, ...written]).filter((problem) =>
    writtenIds.has(problem.id),
  );
  if (problems.length > 0) {
    throw new IssueError("validation", problems.map((p) => p.message).join("; "));
  }
  // idea.md is always present; an Effort opened from a pull request has no idea text.
  writeEffort(effort, "");
  const titled = (issue: Story | Task) => ({ issue, description: `# ${issue.title}\n` });
  commitIssueBatch([{ issue: root }, titled(story), ...tasks.map(titled), { issue: review }], []);
}
