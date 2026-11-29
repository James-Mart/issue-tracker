import type {
  StoryStatus,
  DerivedState,
  EpicStatus,
  Issue,
  MergePolicy,
  Problem,
} from "../schemas.js";
import { isStoryContainer } from "../kind.js";
import { bySequence, bySequenceThenId } from "../order.js";
import { resolveMergeBase } from "../resolve-merge-base.js";
import { checkIntegrity } from "./integrity.js";
import { effectiveMergePolicy, isMergePolicyNode } from "./merge-policy.js";
import { mergeSettingsLockFor } from "./merge-settings-lock.js";
import {
  decomposeRootOf,
  outlineReadyToDecompose,
  type DecomposeRoot,
} from "./decompose-readiness.js";
import { stampedBoardRoots } from "./linked-roots.js";
import { projectContaining, projectTrunk } from "./subtree.js";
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

// An Epic counts as "done" (and so stops blocking its dependents) once its
// derived status is `done` — all its Stories merged. The single source for
// this predicate: consumed by the blocked pass below and by the UI's
// per-dependency badge so both read the same rule.
export function epicIsDone(state: DerivedState | undefined): boolean {
  return state?.epicStatus === "done";
}

type Story = Extract<Issue, { kind: "story" }>;
type Task = Extract<Issue, { kind: "task" }>;
type Epic = Extract<Issue, { kind: "epic" }>;

function planNotFinalOf(
  issue: Epic | Story,
  byId: Map<string, Issue>,
): boolean {
  if (!issue.sourceIdea) return false;
  const idea = byId.get(issue.sourceIdea);
  if (idea?.kind !== "idea") return false;
  if (issue.kind === "story") {
    if (issue.stackedOn) return false;
    const parent = byId.get(issue.partOf);
    if (parent?.kind !== "project") return false;
  }
  return !issue.releasedAt;
}

function stampOlderThanLatest(
  issue: Epic | Story | Task,
  byId: Map<string, Issue>,
): boolean {
  const stamp = issue.sourceOutline;
  if (!stamp) return false;
  const outline = byId.get(stamp.outline);
  if (outline?.kind !== "outline") return false;
  return stamp.version < outline.bodyVersion;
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
    if (stampOlderThanLatest(item, byId)) return true;
    const effortId = effortOfItem(item, byId);
    return effortId !== undefined && coversOlderOutline(item, latestOutlineOf(effortId));
  };

  // A stacked Story forks its parent's tip, so it is not blocked once the parent's
  // tip exists (it has a `branchName`) and the parent's tasks are all `done`
  // (no merge gate). A parent with no `branchName` is not-started: there is no
  // tip to fork yet, so the child stays blocked (guarding against the vacuous
  // `[].every(...)` on a parent with zero tasks). A root Story (no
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

  for (const story of storiesById.values()) {
    const storyStatus = storyStatusOf(story);
    const mergeBase = mergeBaseFor(story);
    const mergeSettingsLock = mergeSettingsLockFor(story, issues, byId);
    state[story.id] = {
      blocked: storyStatus === "not-started" && !parentTipDone(story),
      storyStatus,
      reviewCurrent: reviewCurrentOf(story),
      planNotFinal: planNotFinalOf(story, byId),
      behind: behindItsOutline(story) && !story.merged,
      ...(mergeBase !== undefined ? { mergeBase } : {}),
      ...(mergeSettingsLock ? { mergeSettingsLock } : {}),
    };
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

  const epics = issues.filter((i) => i.kind === "epic");
  for (const container of issues) {
    if (!isStoryContainer(container)) continue;
    const stories = storiesOf.get(container.id) ?? [];
    const started = stories.some((s) => state[s.id]?.storyStatus !== "not-started");
    const epicStatus: EpicStatus =
      stories.length > 0 && stories.every((s) => s.merged)
        ? "done"
        : started
          ? "in-progress"
          : "todo";
    const mergeSettingsLock = mergeSettingsLockFor(container, issues, byId, stories);
    state[container.id] = {
      blocked: false,
      epicStatus,
      ...(container.kind === "epic"
        ? {
            planNotFinal: planNotFinalOf(container, byId),
            behind: stampOlderThanLatest(container, byId) && epicStatus !== "done",
          }
        : {
            merged: epicStatus === "done",
            behind: rootIsBehind(stories, latestOutlineOf(container.effort)),
          }),
      ...(mergeSettingsLock ? { mergeSettingsLock } : {}),
    };
  }

  // An Epic is blocked while any Epic it `blockedBy` is not done (done = all its
  // Stories merged). Computed in a second pass so every Epic's status is known.
  for (const epic of epics) {
    const derived = state[epic.id];
    if (derived)
      derived.blocked = epic.blockedBy.some((dep) => !epicIsDone(state[dep]));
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

  for (const issue of issues) {
    if (issue.kind !== "idea") continue;
    const projectId = issue.partOf;
    const rootsById = new Map<string, number>();
    const addRoot = (id: string, order: number) => {
      rootsById.set(id, order);
    };
    const generatedOutlineIssues: Extract<Issue, { kind: "outline" }>[] = [];
    for (const candidate of issues) {
      if (candidate.kind === "epic") {
        if (
          candidate.sourceIdea === issue.id &&
          candidate.partOf === projectId
        ) {
          addRoot(candidate.id, candidate.order);
        }
      } else if (candidate.kind === "story") {
        if (
          candidate.sourceIdea === issue.id &&
          !candidate.stackedOn &&
          candidate.partOf === projectId
        ) {
          addRoot(candidate.id, candidate.order);
        }
      } else if (
        candidate.kind === "outline" &&
        candidate.sourceIdea === issue.id &&
        candidate.partOf === projectId
      ) {
        generatedOutlineIssues.push(candidate);
      }
    }
    for (const task of issues) {
      if (task.kind !== "task" || task.sourceIdea !== issue.id) continue;
      const story = byId.get(task.partOf);
      if (story?.kind !== "story") continue;
      if (projectContaining(story, byId) !== projectId) continue;
      addRoot(story.id, story.order);
    }
    const roots = [...rootsById.entries()]
      .map(([id, order]) => ({ id, order }))
      .sort(bySequence);
    generatedOutlineIssues.sort(bySequenceThenId);
    const generatedOutlines = generatedOutlineIssues.map((outline) => outline.id);
    state[issue.id] = {
      blocked: false,
      planRoots: roots.map((r) => r.id),
      generatedOutlines,
    };
  }

  const rootsByOutline = new Map<string, DecomposeRoot[]>();
  const openBehindOutlines = new Set<string>();
  for (const root of stampedBoardRoots(issues, state, true)) {
    const bucket = rootsByOutline.get(root.outlineId) ?? [];
    bucket.push(decomposeRootOf(root));
    rootsByOutline.set(root.outlineId, bucket);
    if (!root.archived && root.open && root.behind) {
      openBehindOutlines.add(root.outlineId);
    }
  }
  for (const issue of issues) {
    if (issue.kind !== "outline") continue;
    const existing = state[issue.id] ?? { blocked: false };
    existing.readyToDecompose = outlineReadyToDecompose(
      issue,
      rootsByOutline.get(issue.id) ?? [],
    );
    existing.reconciliationNeeded = openBehindOutlines.has(issue.id);
    existing.placementLive = issue.placementChain !== undefined;
    state[issue.id] = existing;
  }

  return { byId: state, problems };
}
