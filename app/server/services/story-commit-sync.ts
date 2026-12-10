import { existsSync } from "fs";
import { isWorkRootKind } from "../kind.js";
import { nextSiblingOrder } from "../order.js";
import {
  isCommitSyncCheckOpen,
  parseIssue,
  type CommitSyncCheck,
  type Issue,
} from "../schemas.js";
import { MERGED_STORY_APPEND_ERROR } from "./append.js";
import { ancestorIsArchived } from "./archived-visibility.js";
import {
  collectDescendantCommits,
  listFirstParentCommits,
  type BranchCommit,
} from "./change.js";
import type { BusyLookup } from "./conversation-meta-index.js";
import { latestOutlineVersionIfAny } from "./effort-outline.js";
import { idsOccupyingStore } from "./effort-store.js";
import { IssueError } from "./errors.js";
import {
  assertWritesKeepIntegrity,
  commitIssueBatch,
  ensureMigrations,
  list,
  readAll,
  serialize,
  type IssueWrite,
} from "./issues.js";
import { newOutlineCheckStatus } from "./outline-check-queue.js";
import { resolveMergeBaseRef } from "./resolve-merge-base-ref.js";
import { uniqueSlug } from "./slug.js";
import { busyInAnyProcess } from "./source-supersession.js";
import { buildStoryWithCommitSyncCheck } from "./story-commit-sync-check.js";

type Story = Extract<Issue, { kind: "story" }>;

/**
 * How the Story branch's first-parent commits line up with the commits its
 * Tasks record. Only `ready` can be synced: the recorded commits are exactly
 * the oldest commits on the branch, and `untracked` are the ones above them.
 */
export type StoryCommitSync =
  | { state: "ready"; untracked: BranchCommit[] }
  | { state: "in-sync" }
  | { state: "rewritten" }
  | { state: "interleaved" };

export const SYNC_FROM_COMMITS_NO_BRANCH_ERROR = (storyId: string) =>
  `sync-from-commits requires branchName on Story "${storyId}"`;

export const SYNC_FROM_COMMITS_NO_MERGE_BASE_ERROR = (storyId: string) =>
  `sync-from-commits requires mergeBase on Story "${storyId}"`;

export const SYNC_FROM_COMMITS_NO_WORKTREE_ERROR = (storyId: string) =>
  `sync-from-commits requires a readable worktree on Story "${storyId}"`;

export const SYNC_FROM_COMMITS_LOCKED_ERROR = (storyId: string) =>
  `sync-from-commits refuses locked Story "${storyId}"`;

const SYNC_REFUSAL: Record<Exclude<StoryCommitSync["state"], "ready">, (storyId: string) => string> = {
  "in-sync": (storyId) => `Story "${storyId}" has no commits missing from its Tasks`,
  rewritten: (storyId) =>
    `a commit recorded on a Task of Story "${storyId}" is no longer on its branch; history was rewritten`,
  interleaved: (storyId) =>
    `Story "${storyId}" has an unrecorded commit below a recorded one; sync only appends`,
};

function syncableStory(storyId: string, issues: Issue[]): Story {
  const story = issues.find((issue) => issue.id === storyId);
  if (!story || story.kind !== "story") {
    throw new IssueError("not_found", `story "${storyId}" does not exist`);
  }
  if (story.merged) {
    throw new IssueError("validation", MERGED_STORY_APPEND_ERROR(storyId));
  }
  if (story.locked) {
    throw new IssueError("validation", SYNC_FROM_COMMITS_LOCKED_ERROR(storyId));
  }
  if (!story.branchName) {
    throw new IssueError("validation", SYNC_FROM_COMMITS_NO_BRANCH_ERROR(storyId));
  }
  return story;
}

/** First-parent commits on the Story branch over its merge base, oldest first. */
async function readStoryBranchCommits(storyId: string): Promise<BranchCommit[]> {
  const { issues, derived } = list();
  const story = syncableStory(storyId, issues);
  const mergeBase = derived[storyId]?.mergeBase;
  if (!mergeBase) {
    throw new IssueError("validation", SYNC_FROM_COMMITS_NO_MERGE_BASE_ERROR(storyId));
  }
  const worktree = story.worktreePath;
  if (!worktree || !existsSync(worktree)) {
    throw new IssueError("validation", SYNC_FROM_COMMITS_NO_WORKTREE_ERROR(storyId));
  }
  const mergeBaseRef = await resolveMergeBaseRef(worktree, mergeBase, { fetch: false });
  return listFirstParentCommits(worktree, `${mergeBaseRef}...${story.branchName}`);
}

function compareRecordedCommits(
  storyId: string,
  issues: Issue[],
  branch: readonly BranchCommit[],
): StoryCommitSync {
  const recorded = collectDescendantCommits(storyId, issues).map((commit) => commit.sha);
  const onBranch = new Set(branch.map((commit) => commit.sha));
  if (recorded.some((sha) => !onBranch.has(sha))) return { state: "rewritten" };
  if (recorded.some((sha, i) => branch[i]?.sha !== sha)) return { state: "interleaved" };
  const untracked = branch.slice(recorded.length);
  return untracked.length > 0 ? { state: "ready", untracked } : { state: "in-sync" };
}

export async function storyCommitSync(storyId: string): Promise<StoryCommitSync> {
  const branch = await readStoryBranchCommits(storyId);
  return compareRecordedCommits(storyId, readAll().issues, branch);
}

/**
 * The Story's open check with a later sync's commits and Tasks appended, so
 * the check covers the combined set. A `queued` check has told no run its
 * commits, so its first prompt names them all. Any other open check owes its
 * conversation a re-check turn naming the added commits (`recheckCommits`);
 * `waiting` returns to `checking` for that turn and keeps its pending draft.
 */
function foldSyncIntoOpenCheck(
  open: CommitSyncCheck,
  commits: readonly string[],
  taskIds: readonly string[],
): CommitSyncCheck {
  const combined = {
    ...open,
    commits: [...open.commits, ...commits],
    taskIds: [...open.taskIds, ...taskIds],
  };
  if (open.status === "queued") return combined;
  return {
    ...combined,
    status: open.status === "waiting" ? "checking" : open.status,
    recheckCommits: [...(open.recheckCommits ?? []), ...commits],
  };
}

/**
 * Append one done, `manual` Task per branch commit no Task records yet, oldest
 * first, each recording its commit. Refuses unless the Story's sync state is
 * `ready`. In the same atomic batch, a Story with an open `commitSyncCheck`
 * has the new commits and Tasks folded into that record. Otherwise, when the
 * Story's work root belongs to an Effort with a saved outline, the batch
 * writes a new record on the Story: `queued` behind a busy Effort, otherwise
 * `checking`. `sessions` adds this process's starting runs to the busy test.
 */
export async function syncTasksFromCommits(
  storyId: string,
  sessions?: BusyLookup,
): Promise<{ created: string[]; commitSyncCheck?: CommitSyncCheck }> {
  const branch = await readStoryBranchCommits(storyId);
  return serialize(() => {
    ensureMigrations();
    const { issues } = readAll();
    const story = syncableStory(storyId, issues);
    const sync = compareRecordedCommits(storyId, issues, branch);
    if (sync.state !== "ready") {
      throw new IssueError("conflict", SYNC_REFUSAL[sync.state](storyId));
    }

    const root = issues.find((issue) => issue.id === story.partOf);
    const coversOutlineVersion = isWorkRootKind(root)
      ? latestOutlineVersionIfAny(root.effort)
      : undefined;
    const archived = ancestorIsArchived(storyId, issues);
    const taken = idsOccupyingStore(issues.map((issue) => issue.id));
    let order = nextSiblingOrder(issues, "task", storyId, undefined);
    const now = new Date().toISOString();

    const tasks = sync.untracked.map((commit) => {
      const title = commit.subject || commit.sha.slice(0, 12);
      const id = uniqueSlug(title, taken);
      taken.add(id);
      const parsed = parseIssue({
        id,
        kind: "task",
        title,
        partOf: storyId,
        status: "done",
        commits: [commit.sha],
        appended: true,
        manual: true,
        order: order++,
        createdAt: now,
        updatedAt: now,
        ...(coversOutlineVersion !== undefined ? { coversOutlineVersion } : {}),
        ...(archived ? { archived: true } : {}),
      });
      if (!parsed.ok) throw new IssueError("validation", parsed.message);
      return parsed.issue;
    });

    const createdIds = tasks.map((task) => task.id);
    const writes: IssueWrite[] = tasks.map((issue) => ({
      issue,
      description: `# ${issue.title}\n`,
    }));

    const syncedCommits = sync.untracked.map((commit) => commit.sha);
    let commitSyncCheck: CommitSyncCheck | undefined;
    if (isCommitSyncCheckOpen(story.commitSyncCheck)) {
      commitSyncCheck = foldSyncIntoOpenCheck(story.commitSyncCheck, syncedCommits, createdIds);
    } else if (isWorkRootKind(root) && coversOutlineVersion !== undefined) {
      commitSyncCheck = {
        outline: root.effort,
        ...newOutlineCheckStatus(root.effort, issues, busyInAnyProcess(sessions), now),
        commits: syncedCommits,
        taskIds: createdIds,
      };
    }
    if (commitSyncCheck) {
      writes.push({
        issue: buildStoryWithCommitSyncCheck(story, commitSyncCheck, now),
      });
    }

    assertWritesKeepIntegrity(writes, issues);
    commitIssueBatch(writes, []);
    return {
      created: createdIds,
      ...(commitSyncCheck ? { commitSyncCheck } : {}),
    };
  });
}
