import { leafTasksOf } from "../../src/features/issues/lib/derived.js";
import { parseIssue, type Issue } from "../schemas.js";
import type { CopiedChain } from "../schemas/work-root-proposal.js";
import { bySequence, nextSiblingOrder } from "../order.js";
import { IssueError } from "./errors.js";
import { readDescription, type IssueWrite } from "./issues.js";
import { stackedChildren } from "./merge-base.js";
import { firstFreeSuffixedName } from "./slug.js";
import { storyIsUnfinished } from "./work-root-coverage.js";
import type { RootIssue } from "./work-root-record.js";

type Story = Extract<Issue, { kind: "story" }>;
type Task = Extract<Issue, { kind: "task" }>;

function unfinishedSourceStory(
  id: string | undefined,
  sourceRootId: string,
  issues: Issue[],
): Story | undefined {
  const story = issues.find((issue) => issue.id === id);
  if (story?.kind !== "story" || story.partOf !== sourceRootId) return undefined;
  return storyIsUnfinished(story, issues) ? story : undefined;
}

/**
 * The Story copied chain `entry` names, refused unless work root `root` has
 * a source and `copyOf` names an unfinished Story of that source which is
 * not stacked on another unfinished one.
 */
export function requireCopyableChain(entry: CopiedChain, root: RootIssue, issues: Issue[]): Story {
  if (root.source === undefined) {
    throw new IssueError(
      "validation",
      `copyOf "${entry.copyOf}": work root "${root.id}" has no source to copy from`,
    );
  }
  const story = unfinishedSourceStory(entry.copyOf, root.source, issues);
  if (!story) {
    throw new IssueError(
      "validation",
      `copyOf "${entry.copyOf}" is not an unfinished Story of source work root "${root.source}"`,
    );
  }
  const below = unfinishedSourceStory(story.stackedOn, root.source, issues);
  if (below) {
    throw new IssueError(
      "validation",
      `copyOf "${entry.copyOf}" is stacked on unfinished Story "${below.id}"; name the lowest Story of the chain`,
    );
  }
  return story;
}

function parsedCopy(draft: Record<string, unknown>): Issue {
  const parsed = parseIssue(draft);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  return parsed.issue;
}

/**
 * A fresh copy of `task` under Story `storyId`: its title, description,
 * model pin, scores, and outline-version stamp, `todo` with no commits.
 */
function taskCopyWrite(task: Task, id: string, storyId: string, now: string): IssueWrite {
  const issue = parsedCopy({
    id,
    kind: "task",
    title: task.title,
    partOf: storyId,
    order: task.order,
    model: task.model,
    judgment: task.judgment,
    verificationDifficulty: task.verificationDifficulty,
    coversOutlineVersion: task.coversOutlineVersion,
    createdAt: now,
    updatedAt: now,
  });
  return { issue, description: readDescription(task.id) };
}

/**
 * Writes that copy the source chain `entry` names onto work root `root`,
 * refused as `requireCopyableChain` says. The chain is `copyOf` and every
 * unfinished Story stacked above it, transitively. Each Story is written
 * before its Tasks. Each copy takes a new id not in `taken`, which gains it.
 * A Story copy keeps its title, description, labels, attachments, and
 * outline-version stamp and stores `copiedFrom`; it has no branch, pull
 * request, review, comments, or flags. Its unarchived Tasks are copied with
 * it. Copies keep their order and stacking among themselves, and the copy of
 * `copyOf` is stacked on `entry.stackedOn`. `issues` must include every
 * Story already placed in `root`.
 */
export function copiedChainWrites(
  entry: CopiedChain,
  root: RootIssue,
  issues: Issue[],
  taken: Set<string>,
  now: string,
): IssueWrite[] {
  const mint = (sourceId: string): string => {
    const id = firstFreeSuffixedName(sourceId, "", taken);
    taken.add(id);
    return id;
  };
  const copyFrom = (story: Story, stackedOn: string, order: number): IssueWrite[] => {
    const id = mint(story.id);
    const copy = parsedCopy({
      id,
      kind: "story",
      title: story.title,
      partOf: root.id,
      stackedOn,
      order,
      labels: story.labels,
      coversOutlineVersion: story.coversOutlineVersion,
      copiedFrom: story.id,
      createdAt: now,
      updatedAt: now,
    });
    const tasks = leafTasksOf(story, issues)
      .filter((task) => !task.archived)
      .sort(bySequence)
      .map((task) => taskCopyWrite(task, mint(task.id), id, now));
    const above = stackedChildren(story.id, issues)
      .filter((child) => storyIsUnfinished(child, issues))
      .sort(bySequence)
      .flatMap((child) => copyFrom(child, id, child.order));
    return [
      { issue: copy, description: readDescription(story.id), attachmentsFrom: story.id },
      ...tasks,
      ...above,
    ];
  };

  const lowest = requireCopyableChain(entry, root, issues);
  return copyFrom(
    lowest,
    entry.stackedOn,
    nextSiblingOrder(issues, "story", root.id, entry.stackedOn),
  );
}
