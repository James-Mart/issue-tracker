import type {
  StoryStatus,
  DerivedState,
  RootStatus,
  Issue,
  MergePolicy,
  Problem,
} from "../schemas.js";
import { bySequence, bySequenceThenId } from "../order.js";
import { resolveMergeBase } from "../resolve-merge-base.js";
import type { IssueSnapshot } from "./issues-snapshot.js";
import { checkIntegrity } from "./integrity.js";
import { effectiveMergePolicy, isMergePolicyNode } from "./merge-policy.js";
import { mergeSettingsLockFor } from "./merge-settings-lock.js";
import {
  storiesWithActiveReviewOutlineCheck,
  storyHasOpenOutlineCheck,
  storyOutlineCheckOpen,
} from "./outline-check-state.js";
import {
  isReadyToLandWithProgress,
  isRunnableStoryWithProgress,
  type TaskProgressCounts,
} from "./ready-to-land.js";
import { projectTrunk } from "./subtree.js";
import { timePhase } from "./trace-meter.js";
import {
  coversOlderOutline,
  effortOfItem,
  latestOutlineVersionLookup,
  rootIsBehind,
} from "./work-root-coverage.js";

export interface DeriveResult {
  byId: Record<string, DerivedState>;
  problems: Problem[];
}

export type RootDerivedField =
  | "mergePolicy"
  | "mergeSettingsLock"
  | "merged"
  | "superseded"
  | "supersededBy"
  | "activeWorkRoot"
  | "behind"
  | "hasRunnableStory"
  | "outlineCheckStoryId";

export type StoryDerivedField =
  | "mergeBase"
  | "storyStatus"
  | "reviewCurrent"
  | "mergePolicy"
  | "mergeSettingsLock"
  | "blocked"
  | "behind"
  | "top"
  | "awaitingStart"
  | "startRequested"
  | "outlineCheckOpen";

export type TaskDerivedField = "blocked" | "behind";

export type SnapshotDerivedField =
  | RootDerivedField
  | StoryDerivedField
  | TaskDerivedField;

type Root = Extract<Issue, { kind: "root" }>;
type Story = Extract<Issue, { kind: "story" }>;
type Task = Extract<Issue, { kind: "task" }>;

/** Follow `nextOf` from `startId` until it ends or would revisit an id. */
function followChain(
  startId: string,
  nextOf: (id: string) => string | undefined,
): string {
  // Integrity reports a source cycle; the walk stops before it revisits a
  // work root.
  const seen = new Set([startId]);
  let end = startId;
  while (true) {
    const next = nextOf(end);
    if (next === undefined || seen.has(next)) return end;
    seen.add(next);
    end = next;
  }
}

function indexChildren(issues: readonly Issue[]): {
  tasksOf: Map<string, Task[]>;
  storiesOf: Map<string, Story[]>;
} {
  const tasksOf = new Map<string, Task[]>();
  const storiesOf = new Map<string, Story[]>();
  for (const issue of issues) {
    if (issue.kind === "task") {
      const bucket = tasksOf.get(issue.partOf) ?? [];
      bucket.push(issue);
      tasksOf.set(issue.partOf, bucket);
    } else if (issue.kind === "story") {
      const bucket = storiesOf.get(issue.partOf) ?? [];
      bucket.push(issue);
      storiesOf.set(issue.partOf, bucket);
    }
  }
  for (const bucket of tasksOf.values()) bucket.sort(bySequence);
  for (const bucket of storiesOf.values()) bucket.sort(bySequenceThenId);
  return { tasksOf, storiesOf };
}

function unarchivedDerivedRootMap(issues: readonly Issue[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const issue of issues) {
    if (issue.kind === "root" && issue.source !== undefined && !issue.archived) {
      map.set(issue.source, issue.id);
    }
  }
  return map;
}

function behindItsOutline(
  item: Story | Task,
  byId: ReadonlyMap<string, Issue>,
  latestOutlineOf: (effortId: string) => number | undefined,
): boolean {
  const effortId = effortOfItem(item, byId);
  return effortId !== undefined && coversOlderOutline(item, latestOutlineOf(effortId));
}

// A stacked Story forks its parent's tip, so it is not blocked once the parent's
// tip exists (it has a `branchName`) and the parent's tasks are all `done`
// (no merge gate). A parent with no `branchName` is not-started: there is no
// tip to fork yet, so the child stays blocked (guarding against the vacuous
// `[].every(...)` on a parent with zero tasks). A first-layer Story (no
// `stackedOn`) has no parent to wait on and is not blocked.
function parentTipDone(
  story: Story,
  byId: ReadonlyMap<string, Issue>,
  tasksFor: (storyId: string) => readonly Task[],
): boolean {
  if (!story.stackedOn) return true;
  const parent = byId.get(story.stackedOn);
  if (parent?.kind !== "story") return false;
  if (!parent.branchName) return false;
  return tasksFor(parent.id).every((t) => t.status === "done");
}

function storyStatusOf(story: Story, children: readonly Task[]): StoryStatus {
  if (story.merged) return "merged";
  const allDone = children.every((t) => t.status === "done");
  if (children.length > 0 && allDone && story.prUrl) return "pr-open";
  if (story.branchName) return "in-progress";
  return "not-started";
}

function reviewCurrentOf(story: Story, tasks: readonly Task[]): boolean {
  if (!story.review) return false;
  const reviewed = new Set(story.reviewedTasks);
  return tasks.every((task) => task.status === "done" && reviewed.has(task.id));
}

function topOf(story: Story, byId: ReadonlyMap<string, Issue>): boolean {
  if (story.archived) return false;
  const seen = new Set<string>([story.id]);
  let cursor: Story = story;
  while (cursor.stackedOn) {
    if (seen.has(cursor.stackedOn)) return false;
    const parent = byId.get(cursor.stackedOn);
    if (parent?.kind !== "story" || !parent.merged) return false;
    seen.add(parent.id);
    cursor = parent;
  }
  return true;
}

function startRequestedOf(story: Story, storyStatus: StoryStatus): boolean {
  return (
    !story.archived &&
    story.startRequestedAt !== undefined &&
    storyStatus === "not-started"
  );
}

function taskProgressOf(tasks: readonly Task[] | undefined): TaskProgressCounts | undefined {
  if (!tasks || tasks.length === 0) return undefined;
  let done = 0;
  for (const task of tasks) {
    if (task.status === "done") done += 1;
  }
  return { done, total: tasks.length };
}

function awaitingStartOf(
  story: Story,
  storyStatus: StoryStatus,
  parent: Story | undefined,
  parentState: DerivedState | undefined,
  parentTasks: readonly Task[] | undefined,
): boolean {
  return (
    !story.archived &&
    storyStatus === "not-started" &&
    story.startRequestedAt === undefined &&
    parent !== undefined &&
    isReadyToLandWithProgress(parent, parentState, taskProgressOf(parentTasks))
  );
}

function taskBlockedOf(
  task: Task,
  byId: ReadonlyMap<string, Issue>,
  sortedSiblings: readonly Task[],
): boolean {
  if (task.status !== "todo") return false;
  const story = byId.get(task.partOf);
  const hasStory =
    story?.kind === "story" && Boolean(story.branchName) && !story.merged;
  if (!hasStory) return true;
  const index = sortedSiblings.findIndex((sibling) => sibling.id === task.id);
  const earlierDone = sortedSiblings
    .slice(0, index)
    .every((t) => t.status === "done");
  return !earlierDone;
}

function storyBehindOf(
  story: Story,
  byId: ReadonlyMap<string, Issue>,
  latestOutlineOf: (effortId: string) => number | undefined,
): boolean {
  if (story.merged) return false;
  return behindItsOutline(story, byId, latestOutlineOf);
}

function taskBehindOf(
  task: Task,
  byId: ReadonlyMap<string, Issue>,
  latestOutlineOf: (effortId: string) => number | undefined,
): boolean {
  const story = byId.get(task.partOf);
  if (story?.kind === "story" && story.merged) return false;
  return behindItsOutline(task, byId, latestOutlineOf);
}

function rootIsDone(stories: readonly Story[]): boolean {
  return stories.length > 0 && stories.every((s) => s.merged);
}

function firstOutlineCheckStoryId(
  stories: readonly Story[],
  activeReviewStories: ReadonlySet<string>,
): string | undefined {
  return stories.find((story) =>
    storyOutlineCheckOpen(story, activeReviewStories),
  )?.id;
}

function rootHasRunnableStory(
  stories: readonly Story[],
  tasksOf: ReadonlyMap<string, readonly Task[]>,
  byId: ReadonlyMap<string, Issue>,
  policyCache: Map<string, MergePolicy>,
  activeReviewStories: ReadonlySet<string>,
  stateById?: Readonly<Record<string, DerivedState>>,
): boolean {
  return stories.some((story) => {
    const tasks = tasksOf.get(story.id) ?? [];
    const storyState =
      stateById?.[story.id] ??
      readinessStateForStory(
        story,
        tasks,
        byId,
        policyCache,
        storyOutlineCheckOpen(story, activeReviewStories),
      );
    return isRunnableStoryWithProgress(story, storyState, taskProgressOf(tasks));
  });
}

function supersededByFor(
  root: Root,
  stories: readonly Story[],
  derivedRoots: ReadonlyMap<string, string>,
): string | undefined {
  return root.archived || rootIsDone(stories) ? undefined : derivedRoots.get(root.id);
}

/** Derive one Story's `mergeBase` directly from the snapshot's index without a full derive pass. */
export function deriveStoryMergeBase(
  story: Story,
  byId: ReadonlyMap<string, Issue>,
): string | undefined {
  const trunk = projectTrunk(story, byId);
  return resolveMergeBase(story, [], undefined, trunk, byId);
}

function readinessStateForStory(
  story: Story,
  tasks: readonly Task[],
  byId: ReadonlyMap<string, Issue>,
  policyCache: Map<string, MergePolicy>,
  outlineCheckOpen: boolean,
): DerivedState {
  const storyStatus = storyStatusOf(story, tasks);
  return {
    blocked: false,
    storyStatus,
    reviewCurrent: reviewCurrentOf(story, tasks),
    mergePolicy: effectiveMergePolicy(story.id, byId, policyCache),
    top: topOf(story, byId),
    startRequested: startRequestedOf(story, storyStatus),
    outlineCheckOpen,
  };
}

function deriveStoryField(
  snapshot: IssueSnapshot,
  story: Story,
  field: StoryDerivedField,
): DerivedState[StoryDerivedField] {
  switch (field) {
    case "mergeBase":
      return deriveStoryMergeBase(story, snapshot.byId);
    case "mergePolicy":
      return effectiveMergePolicy(story.id, snapshot.byId);
    case "mergeSettingsLock":
      return mergeSettingsLockFor(story, snapshot.issues, snapshot.byId);
    case "behind":
      return storyBehindOf(story, snapshot.byId, latestOutlineVersionLookup());
    case "top":
      return topOf(story, snapshot.byId);
    case "outlineCheckOpen":
      return storyHasOpenOutlineCheck(story, snapshot.issues);
    case "storyStatus":
    case "reviewCurrent":
    case "blocked":
    case "startRequested":
    case "awaitingStart": {
      const { tasksOf } = indexChildren(snapshot.issues);
      const tasksFor = (storyId: string): readonly Task[] => tasksOf.get(storyId) ?? [];
      const storyTasks = tasksFor(story.id);
      const status = storyStatusOf(story, storyTasks);
      if (field === "storyStatus") return status;
      if (field === "reviewCurrent") return reviewCurrentOf(story, storyTasks);
      if (field === "blocked") {
        return status === "not-started" && !parentTipDone(story, snapshot.byId, tasksFor);
      }
      if (field === "startRequested") return startRequestedOf(story, status);
      const parent = story.stackedOn ? snapshot.byId.get(story.stackedOn) : undefined;
      if (parent?.kind !== "story") return false;
      const parentTasks = tasksFor(parent.id);
      const parentState = readinessStateForStory(
        parent,
        parentTasks,
        snapshot.byId,
        new Map(),
        storyHasOpenOutlineCheck(parent, snapshot.issues),
      );
      return awaitingStartOf(story, status, parent, parentState, parentTasks);
    }
    default:
      throw new Error(`unknown derived field "${String(field)}" for story`);
  }
}

function deriveTaskField(
  snapshot: IssueSnapshot,
  task: Task,
  field: TaskDerivedField,
): DerivedState[TaskDerivedField] {
  switch (field) {
    case "blocked": {
      const { tasksOf } = indexChildren(snapshot.issues);
      return taskBlockedOf(task, snapshot.byId, tasksOf.get(task.partOf) ?? []);
    }
    case "behind":
      return taskBehindOf(task, snapshot.byId, latestOutlineVersionLookup());
    default:
      throw new Error(`unknown derived field "${String(field)}" for task`);
  }
}

function deriveRootField(
  snapshot: IssueSnapshot,
  root: Root,
  field: RootDerivedField,
): DerivedState[RootDerivedField] {
  if (field === "mergePolicy") {
    return effectiveMergePolicy(root.id, snapshot.byId);
  }
  const { tasksOf, storiesOf } = indexChildren(snapshot.issues);
  const stories = storiesOf.get(root.id) ?? [];
  switch (field) {
    case "mergeSettingsLock":
      return mergeSettingsLockFor(root, snapshot.issues, snapshot.byId, stories);
    case "merged":
      return rootIsDone(stories);
    case "superseded":
      return (
        supersededByFor(root, stories, unarchivedDerivedRootMap(snapshot.issues)) !==
        undefined
      );
    case "supersededBy":
      return supersededByFor(root, stories, unarchivedDerivedRootMap(snapshot.issues));
    case "activeWorkRoot": {
      const derivedRoots = unarchivedDerivedRootMap(snapshot.issues);
      const nextOf = (id: string): string | undefined => {
        const candidate = snapshot.byId.get(id);
        if (candidate?.kind !== "root") return undefined;
        return supersededByFor(candidate, storiesOf.get(id) ?? [], derivedRoots);
      };
      if (nextOf(root.id) === undefined) return undefined;
      return followChain(root.id, nextOf);
    }
    case "behind":
      return rootIsBehind(stories, latestOutlineVersionLookup()(root.effort));
    case "hasRunnableStory":
      return rootHasRunnableStory(
        stories,
        tasksOf,
        snapshot.byId,
        new Map<string, MergePolicy>(),
        storiesWithActiveReviewOutlineCheck(snapshot.issues),
      );
    case "outlineCheckStoryId":
      return firstOutlineCheckStoryId(
        stories,
        storiesWithActiveReviewOutlineCheck(snapshot.issues),
      );
    default:
      throw new Error(`unknown derived field "${String(field)}" for root`);
  }
}

/**
 * Derive one field of one issue from an already-read store snapshot, avoiding
 * full-store derivation and checking the filesystem at most for that issue's
 * own Effort outline when `field` is `"behind"`.
 */
export function deriveIssueField(
  snapshot: IssueSnapshot,
  issue: Story,
  field: StoryDerivedField,
): DerivedState[StoryDerivedField];
export function deriveIssueField(
  snapshot: IssueSnapshot,
  issue: Task,
  field: TaskDerivedField,
): DerivedState[TaskDerivedField];
export function deriveIssueField(
  snapshot: IssueSnapshot,
  issue: Root,
  field: RootDerivedField,
): DerivedState[RootDerivedField];
export function deriveIssueField(
  snapshot: IssueSnapshot,
  issue: Issue,
  field: SnapshotDerivedField,
): DerivedState[SnapshotDerivedField];
export function deriveIssueField(
  snapshot: IssueSnapshot,
  issue: Issue,
  field: SnapshotDerivedField,
): DerivedState[SnapshotDerivedField] {
  return timePhase("derive", () => {
    if (issue.kind === "story") {
      return deriveStoryField(snapshot, issue, field as StoryDerivedField);
    }
    if (issue.kind === "task") {
      return deriveTaskField(snapshot, issue, field as TaskDerivedField);
    }
    if (issue.kind === "root") {
      return deriveRootField(snapshot, issue, field as RootDerivedField);
    }
    throw new Error(`cannot derive snapshot field "${field}" for ${issue.kind}`);
  });
}

export function derive(issues: Issue[]): DeriveResult {
  return timePhase("derive", () => deriveAll(issues));
}

function deriveAll(issues: Issue[]): DeriveResult {
  const problems = checkIntegrity(issues);
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const { tasksOf, storiesOf } = indexChildren(issues);

  const state: Record<string, DerivedState> = {};

  const latestOutlineOf = latestOutlineVersionLookup();
  const tasksFor = (storyId: string): readonly Task[] => tasksOf.get(storyId) ?? [];

  const storiesById = new Map<string, Story>();
  for (const issue of issues) {
    if (issue.kind === "story") storiesById.set(issue.id, issue);
  }
  const trunkForStory = (story: Story): string => projectTrunk(story, byId);
  // Cache stacked walks only (siblings share stackedOn + trunk). Unstacked is a
  // single override/trunk lookup — resolve directly so the cache cannot drift.
  const mergeBaseCache = new Map<string, string | undefined>();
  const mergeBaseFor = (story: Story): string | undefined => {
    const trunk = trunkForStory(story);
    if (!story.stackedOn) {
      return resolveMergeBase(story, issues, storiesById, trunk, byId);
    }
    const cacheKey = `${story.stackedOn}\0${trunk}`;
    if (mergeBaseCache.has(cacheKey)) {
      return mergeBaseCache.get(cacheKey);
    }
    const value = resolveMergeBase(story, issues, storiesById, trunk, byId);
    mergeBaseCache.set(cacheKey, value);
    return value;
  };

  const effectivePolicyCache = new Map<string, MergePolicy>();
  const activeReviewStories = storiesWithActiveReviewOutlineCheck(issues);

  for (const story of storiesById.values()) {
    const tasks = tasksFor(story.id);
    const storyStatus = storyStatusOf(story, tasks);
    const mergeBase = mergeBaseFor(story);
    const mergeSettingsLock = mergeSettingsLockFor(story, issues, byId);
    state[story.id] = {
      blocked: storyStatus === "not-started" && !parentTipDone(story, byId, tasksFor),
      storyStatus,
      reviewCurrent: reviewCurrentOf(story, tasks),
      behind: storyBehindOf(story, byId, latestOutlineOf),
      mergePolicy: effectiveMergePolicy(story.id, byId, effectivePolicyCache),
      top: topOf(story, byId),
      startRequested: startRequestedOf(story, storyStatus),
      outlineCheckOpen: storyOutlineCheckOpen(story, activeReviewStories),
      ...(mergeBase !== undefined ? { mergeBase } : {}),
      ...(mergeSettingsLock ? { mergeSettingsLock } : {}),
    };
  }

  // Second pass: awaitingStart reads each parent Story's completed DerivedState.
  for (const story of storiesById.values()) {
    const storyState = state[story.id];
    const parent = story.stackedOn ? storiesById.get(story.stackedOn) : undefined;
    storyState.awaitingStart = awaitingStartOf(
      story,
      storyState.storyStatus!,
      parent,
      parent ? state[parent.id] : undefined,
      parent ? tasksOf.get(parent.id) : undefined,
    );
  }

  for (const task of issues.filter((i): i is Task => i.kind === "task")) {
    const siblings = tasksOf.get(task.partOf) ?? [];
    state[task.id] = {
      blocked: taskBlockedOf(task, byId, siblings),
      behind: taskBehindOf(task, byId, latestOutlineOf),
    };
  }

  const unarchivedDerivedRootOf = unarchivedDerivedRootMap(issues);

  for (const root of issues) {
    if (root.kind !== "root") continue;
    const stories = storiesOf.get(root.id) ?? [];
    const started = stories.some((s) => state[s.id]?.storyStatus !== "not-started");
    const rootStatus: RootStatus = rootIsDone(stories)
      ? "done"
      : started
        ? "in-progress"
        : "todo";
    const mergeSettingsLock = mergeSettingsLockFor(root, issues, byId, stories);
    const supersededBy = supersededByFor(root, stories, unarchivedDerivedRootOf);
    const outlineCheckStoryId = firstOutlineCheckStoryId(
      stories,
      activeReviewStories,
    );
    state[root.id] = {
      blocked: false,
      rootStatus,
      merged: rootStatus === "done",
      superseded: supersededBy !== undefined,
      ...(supersededBy !== undefined ? { supersededBy } : {}),
      behind: rootIsBehind(stories, latestOutlineOf(root.effort)),
      hasRunnableStory: rootHasRunnableStory(
        stories,
        tasksOf,
        byId,
        effectivePolicyCache,
        activeReviewStories,
        state,
      ),
      ...(outlineCheckStoryId !== undefined ? { outlineCheckStoryId } : {}),
      ...(mergeSettingsLock ? { mergeSettingsLock } : {}),
    };
  }

  for (const root of issues) {
    if (root.kind !== "root" || !state[root.id].superseded) continue;
    state[root.id].activeWorkRoot = followChain(root.id, (id) => state[id].supersededBy);
  }

  for (const issue of issues) {
    if (!isMergePolicyNode(issue)) continue;
    const mergePolicy = effectiveMergePolicy(issue.id, byId, effectivePolicyCache);
    const prior = state[issue.id];
    if (prior) {
      prior.mergePolicy = mergePolicy;
    } else {
      state[issue.id] = { blocked: false, mergePolicy };
    }
  }

  return { byId: state, problems };
}
