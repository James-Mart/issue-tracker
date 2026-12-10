import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { UPDATE_FROM_MERGE_BASE_TITLE } from "../issue-constants.js";
import type { Issue } from "../schemas.js";
import type { StoryApplyDoc } from "./apply-schema.js";
import { appendTasks, type AppendSummary } from "./append.js";
import { deriveStoryMergeBase } from "./derive.js";
import { IssueError } from "./errors.js";
import { refIsAncestor } from "./git-read.js";
import {
  assertGuestAllowsOutwardEffect,
  GUEST_REFUSED_UPDATE_FROM_MERGE_BASE,
} from "./guest-outward-effects.js";
import { list, readMigratedSnapshot, type IssueSnapshot } from "./issues.js";
import { resolveMergeBaseRef } from "./resolve-merge-base-ref.js";
import { idsOccupyingStore } from "./effort-store.js";
import { uniqueSlug } from "./slug.js";
import { ancestorChain } from "./subtree.js";

const servicesDir = fileURLToPath(new URL(".", import.meta.url));
const templatePath = join(
  servicesDir,
  "..",
  "templates",
  "update-from-merge-base.md",
);

const PLACEHOLDER_PATTERN = /\{\{(\w+)\}\}/;

function requireRef(name: string, value: string): void {
  if (value) return;
  throw new IssueError(
    "validation",
    `merge-base task description requires ${name}`,
  );
}

export function renderMergeBaseTaskDescription({
  storyId,
  branchName,
  mergeBase,
}: {
  storyId: string;
  branchName: string;
  mergeBase: string;
}): string {
  requireRef("storyId", storyId);
  requireRef("branchName", branchName);
  requireRef("mergeBase", mergeBase);

  const template = readFileSync(templatePath, "utf8");
  const rendered = template
    .replaceAll("{{storyId}}", storyId)
    .replaceAll("{{branchName}}", branchName);

  const leftover = rendered.match(PLACEHOLDER_PATTERN);
  if (leftover) {
    throw new IssueError(
      "validation",
      `unsubstituted placeholder in merge-base task template: ${leftover[0]}`,
    );
  }

  return rendered;
}

export const MERGE_BASE_TASK_TITLE = UPDATE_FROM_MERGE_BASE_TITLE;

export const UPDATE_FROM_MERGE_BASE_NO_BRANCH_ERROR = (storyId: string) =>
  `update-from-merge-base requires branchName on Story "${storyId}"`;

export const UPDATE_FROM_MERGE_BASE_NO_MERGE_BASE_ERROR = (storyId: string) =>
  `update-from-merge-base requires mergeBase on Story "${storyId}"`;

export const UPDATE_FROM_MERGE_BASE_OPEN_TASK_ERROR = (storyId: string) =>
  `update-from-merge-base already has an open task on Story "${storyId}"`;

export const BEHIND_MERGE_BASE_NO_BRANCH_ERROR = (storyId: string) =>
  `behindMergeBase requires branchName on Story "${storyId}"`;

export const BEHIND_MERGE_BASE_NO_MERGE_BASE_ERROR = (storyId: string) =>
  `behindMergeBase requires mergeBase on Story "${storyId}"`;

export const BEHIND_MERGE_BASE_NO_WORKTREE_ERROR = (storyId: string) =>
  `behindMergeBase requires a readable worktree on Story "${storyId}"`;

function hasOpenMergeBaseTask(storyId: string, issues: Issue[]): boolean {
  return issues.some(
    (issue) =>
      issue.kind === "task" &&
      issue.partOf === storyId &&
      issue.title === MERGE_BASE_TASK_TITLE &&
      issue.status !== "done",
  );
}

export type StoryMergeBase = {
  detail: Extract<Issue, { kind: "story" }>;
  branchName: string;
  mergeBase: string;
};

export type StoryMergeBaseContext = StoryMergeBase & { worktree: string };

/** Resolve and validate the Story, its `branchName`, and its derived `mergeBase`. */
export function requireStoryMergeBase(
  storyId: string,
  snapshot: IssueSnapshot,
): StoryMergeBase {
  const detail = snapshot.byId.get(storyId);
  if (!detail || detail.kind !== "story") {
    throw new IssueError("not_found", `story "${storyId}" does not exist`);
  }
  const branchName = detail.branchName;
  if (!branchName) {
    throw new IssueError("validation", BEHIND_MERGE_BASE_NO_BRANCH_ERROR(storyId));
  }
  const mergeBase = deriveStoryMergeBase(detail, snapshot.byId);
  if (!mergeBase) {
    throw new IssueError(
      "validation",
      BEHIND_MERGE_BASE_NO_MERGE_BASE_ERROR(storyId),
    );
  }
  return { detail, branchName, mergeBase };
}

/** `requireStoryMergeBase`, plus the readable worktree that merge-base git reads run in. */
export function requireStoryMergeBaseContext(
  storyId: string,
  snapshot: IssueSnapshot,
): StoryMergeBaseContext {
  const { detail, branchName, mergeBase } = requireStoryMergeBase(storyId, snapshot);
  const worktree = detail.worktreePath;
  if (!worktree || !existsSync(worktree)) {
    throw new IssueError(
      "validation",
      BEHIND_MERGE_BASE_NO_WORKTREE_ERROR(storyId),
    );
  }
  return { detail, branchName, mergeBase, worktree };
}

/** Derived on read from the Story worktree. Not stored. */
export async function storyBehindMergeBase(
  storyId: string,
  snapshot: IssueSnapshot = readMigratedSnapshot(),
): Promise<boolean> {
  const { branchName, mergeBase, worktree } = requireStoryMergeBaseContext(
    storyId,
    snapshot,
  );
  const mergeBaseRef = await resolveMergeBaseRef(worktree, mergeBase);
  return !refIsAncestor(worktree, mergeBaseRef, branchName);
}

function mergeBaseAppendDoc(
  story: Extract<Issue, { kind: "story" }>,
  issues: Issue[],
  description: string,
): StoryApplyDoc {
  return {
    project: ancestorChain(story.id, issues)[0]!.id,
    story: {
      id: story.id,
      title: story.title,
      children: [
        {
          kind: "task",
          id: uniqueSlug(
            MERGE_BASE_TASK_TITLE,
            idsOccupyingStore(issues.map((issue) => issue.id)),
          ),
          title: MERGE_BASE_TASK_TITLE,
          description,
        },
      ],
    },
  };
}

export function appendUpdateFromMergeBase(storyId: string): Promise<AppendSummary> {
  assertGuestAllowsOutwardEffect(GUEST_REFUSED_UPDATE_FROM_MERGE_BASE);
  const { issues, derived } = list();
  const detail = issues.find((issue) => issue.id === storyId);
  if (!detail || detail.kind !== "story") {
    throw new IssueError("not_found", `story "${storyId}" does not exist`);
  }
  if (!detail.branchName) {
    throw new IssueError(
      "validation",
      UPDATE_FROM_MERGE_BASE_NO_BRANCH_ERROR(storyId),
    );
  }

  const mergeBase = derived[storyId]?.mergeBase;
  if (!mergeBase) {
    throw new IssueError(
      "validation",
      UPDATE_FROM_MERGE_BASE_NO_MERGE_BASE_ERROR(storyId),
    );
  }
  if (hasOpenMergeBaseTask(storyId, issues)) {
    throw new IssueError(
      "validation",
      UPDATE_FROM_MERGE_BASE_OPEN_TASK_ERROR(storyId),
    );
  }

  const description = renderMergeBaseTaskDescription({
    storyId,
    branchName: detail.branchName,
    mergeBase,
  });
  const doc = mergeBaseAppendDoc(detail, issues, description);
  return appendTasks({ storyId, doc });
}
