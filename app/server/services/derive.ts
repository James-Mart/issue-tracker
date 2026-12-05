import type {
  StoryStatus,
  DerivedState,
  RootStatus,
  Issue,
  MergePolicy,
  Problem,
} from "../schemas.js";
import { bySequence } from "../order.js";
import { resolveMergeBase } from "../resolve-merge-base.js";
import { checkIntegrity } from "./integrity.js";
import { effectiveMergePolicy, isMergePolicyNode } from "./merge-policy.js";
import { mergeSettingsLockFor } from "./merge-settings-lock.js";
import {
  isReadyToLandWithProgress,
  isRunnableStoryWithProgress,
} from "./ready-to-land.js";
import { projectTrunk } from "./subtree.js";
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

type Story = Extract<Issue, { kind: "story" }>;
type Task = Extract<Issue, { kind: "task" }>;

/** The work root reached by following `supersededBy` from `rootId` until it ends. */
function endOfDerivedChain(rootId: string, state: Record<string, DerivedState>): string {
  // Integrity reports a source cycle; the walk stops before it revisits a
  // work root.
  const seen = new Set([rootId]);
  let end = rootId;
  while (true) {
    const next = state[end].supersededBy;
    if (next === undefined || seen.has(next)) return end;
    seen.add(next);
    end = next;
  }
}

export function derive(issues: Issue[]): DeriveResult {
  const problems = checkIntegrity(issues);
  const byId = new Map(issues.map((issue) => [issue.id, issue]));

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

  const state: Record<string, DerivedState> = {};

  const latestOutlineOf = latestOutlineVersionLookup();
  const behindItsOutline = (item: Story | Task): boolean => {
    const effortId = effortOfItem(item, byId);
    return effortId !== undefined && coversOlderOutline(item, latestOutlineOf(effortId));
  };

  // A stacked Story forks its parent's tip, so it is not blocked once the parent's
  // tip exists (it has a `branchName`) and the parent's tasks are all `done`
  // (no merge gate). A parent with no `branchName` is not-started: there is no
  // tip to fork yet, so the child stays blocked (guarding against the vacuous
  // `[].every(...)` on a parent with zero tasks). A first-layer Story (no
  // `stackedOn`) has no parent to wait on and is not blocked.
  const parentTipDone = (story: Story): boolean => {
    if (!story.stackedOn) return true;
    const parent = byId.get(story.stackedOn);
    if (parent?.kind !== "story") return false;
    if (!parent.branchName) return false;
    return (tasksOf.get(parent.id) ?? []).every((t) => t.status === "done");
  };

  const storyStatusOf = (story: Story): StoryStatus => {
    if (story.merged) return "merged";
    const children = tasksOf.get(story.id) ?? [];
    const allDone = children.every((t) => t.status === "done");
    if (children.length > 0 && allDone && story.prUrl) return "pr-open";
    if (story.branchName) return "in-progress";
    return "not-started";
  };

  const reviewCurrentOf = (story: Story): boolean => {
    if (!story.review) return false;
    const tasks = tasksOf.get(story.id) ?? [];
    const reviewed = new Set(story.reviewedTasks);
    return tasks.every((task) => task.status === "done" && reviewed.has(task.id));
  };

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

  const topOf = (story: Story): boolean => {
    if (story.archived) return false;
    const seen = new Set<string>([story.id]);
    let cursor: Story = story;
    while (cursor.stackedOn) {
      if (seen.has(cursor.stackedOn)) return false;
      const parent = storiesById.get(cursor.stackedOn);
      if (!parent || !parent.merged) return false;
      seen.add(parent.id);
      cursor = parent;
    }
    return true;
  };

  for (const story of storiesById.values()) {
    const storyStatus = storyStatusOf(story);
    const mergeBase = mergeBaseFor(story);
    const mergeSettingsLock = mergeSettingsLockFor(story, issues, byId);
    state[story.id] = {
      blocked: storyStatus === "not-started" && !parentTipDone(story),
      storyStatus,
      reviewCurrent: reviewCurrentOf(story),
      behind: behindItsOutline(story) && !story.merged,
      mergePolicy: effectiveMergePolicy(story.id, byId, effectivePolicyCache),
      top: topOf(story),
      startRequested:
        !story.archived &&
        story.startRequestedAt !== undefined &&
        storyStatus === "not-started",
      ...(mergeBase !== undefined ? { mergeBase } : {}),
      ...(mergeSettingsLock ? { mergeSettingsLock } : {}),
    };
  }

  const taskProgressOf = (storyId: string) => {
    const tasks = tasksOf.get(storyId);
    if (!tasks || tasks.length === 0) return undefined;
    let done = 0;
    for (const task of tasks) {
      if (task.status === "done") done += 1;
    }
    return { done, total: tasks.length };
  };

  // Second pass: awaitingStart reads each parent Story's completed DerivedState.
  for (const story of storiesById.values()) {
    const storyState = state[story.id];
    const parent = story.stackedOn ? storiesById.get(story.stackedOn) : undefined;
    storyState.awaitingStart =
      !story.archived &&
      storyState.storyStatus === "not-started" &&
      story.startRequestedAt === undefined &&
      parent !== undefined &&
      isReadyToLandWithProgress(parent, state[parent.id], taskProgressOf(parent.id));
  }

  for (const task of issues.filter((i): i is Task => i.kind === "task")) {
    const story = byId.get(task.partOf);
    const hasStory =
      story?.kind === "story" && Boolean(story.branchName) && !story.merged;
    const siblings = tasksOf.get(task.partOf) ?? [];
    const earlierDone = siblings
      .slice(0, siblings.indexOf(task))
      .every((t) => t.status === "done");
    const storyIsMerged = story?.kind === "story" && story.merged;
    state[task.id] = {
      blocked: task.status === "todo" && !(hasStory && earlierDone),
      behind: behindItsOutline(task) && !storyIsMerged,
    };
  }

  const unarchivedDerivedRootOf = new Map<string, string>();
  for (const issue of issues) {
    if (issue.kind === "root" && issue.source !== undefined && !issue.archived) {
      unarchivedDerivedRootOf.set(issue.source, issue.id);
    }
  }

  for (const root of issues) {
    if (root.kind !== "root") continue;
    const stories = storiesOf.get(root.id) ?? [];
    const started = stories.some((s) => state[s.id]?.storyStatus !== "not-started");
    const rootStatus: RootStatus =
      stories.length > 0 && stories.every((s) => s.merged)
        ? "done"
        : started
          ? "in-progress"
          : "todo";
    const mergeSettingsLock = mergeSettingsLockFor(root, issues, byId, stories);
    const supersededBy =
      root.archived || rootStatus === "done" ? undefined : unarchivedDerivedRootOf.get(root.id);
    state[root.id] = {
      blocked: false,
      rootStatus,
      merged: rootStatus === "done",
      superseded: supersededBy !== undefined,
      ...(supersededBy !== undefined ? { supersededBy } : {}),
      behind: rootIsBehind(stories, latestOutlineOf(root.effort)),
      hasRunnableStory: stories.some((story) =>
        isRunnableStoryWithProgress(
          story,
          state[story.id],
          taskProgressOf(story.id),
        ),
      ),
      ...(mergeSettingsLock ? { mergeSettingsLock } : {}),
    };
  }

  for (const root of issues) {
    if (root.kind !== "root" || !state[root.id].superseded) continue;
    state[root.id].activeWorkRoot = endOfDerivedChain(root.id, state);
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
