import { isWorkRootKind } from "../kind.js";
import type { DerivedState, Issue, IssueDetail } from "../schemas.js";
import { workRootPlanIsFinal } from "../../src/features/issues/lib/derived.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import {
  archiveIdleConversation,
  type BusyLookup,
} from "./conversations.js";
import { derive } from "./derive.js";
import { assertEmptyRequestBody } from "./empty-request-body.js";
import { IssueError, refuseConflict } from "./errors.js";
import { checkIntegrity } from "./integrity.js";
import {
  commitIssueBatch,
  ensureMigrations,
  read,
  readAll,
  readIssueOrThrow,
  serialize,
  type IssueWrite,
} from "./issues.js";
import { refuseWhileOutlineCheckOpen } from "./outline-check-hold.js";
import { projectContaining } from "./subtree.js";
import { refuseSupersededWorkRoot } from "./superseded-work-root.js";
import {
  isWorkRootIdle,
  refuseWorkQueueConflict,
  stampWorkRootForQueue,
} from "./work-queue.js";
import { drainWorkQueue } from "./work-queue-launcher.js";
import { releasableRootSessions, type WorkRoot } from "./work-slots.js";

type Story = Extract<Issue, { kind: "story" }>;
type StoryDetail = Extract<IssueDetail, { kind: "story" }>;
type WorkRootDetail = Extract<IssueDetail, { kind: "root" }>;

export interface StartStackedStoryResult {
  story: StoryDetail & { startRequestedAt: string };
  root: WorkRootDetail;
  queued: boolean;
}

/** Body of `POST /api/issues/:id/start`. Any field is refused. */
export function assertEmptyStartBody(body: unknown): void {
  assertEmptyRequestBody(body, "invalid start body");
}

function assertStoryCanStart(
  story: Story,
  byId: ReadonlyMap<string, Issue>,
  derivedById: Record<string, DerivedState>,
): void {
  if (story.archived) {
    refuseConflict("archived", `story "${story.title}" is archived`);
  }
  const storyState = derivedById[story.id];
  if (story.merged || storyState?.storyStatus === "merged") {
    refuseConflict("merged", `story "${story.title}" is already merged`);
  }
  if (storyState?.storyStatus !== "not-started") {
    refuseConflict(
      "already-started",
      `story "${story.title}" has already started`,
    );
  }
  if (story.startRequestedAt !== undefined) {
    refuseConflict(
      "already-start-requested",
      `story "${story.title}" already has startRequestedAt set`,
    );
  }
  if (!story.stackedOn) {
    refuseConflict(
      "not-stacked",
      `story "${story.title}" is not stacked on another story`,
    );
  }
  const parent = byId.get(story.stackedOn);
  if (parent?.kind !== "story") {
    refuseConflict(
      "not-awaiting-start",
      `story "${story.title}" is not awaiting start: stackedOn parent "${story.stackedOn}" is missing`,
    );
  }
  if (parent.merged || derivedById[parent.id]?.storyStatus === "merged") {
    refuseConflict(
      "parent-merged",
      `story "${story.title}" is not awaiting start: parent story "${parent.title}" is already merged`,
    );
  }
  if (!storyState.awaitingStart) {
    refuseConflict(
      "parent-not-ready-to-land",
      `story "${story.title}" is not awaiting start: parent story "${parent.title}" is not ready to land`,
    );
  }
}

interface StartPlan {
  writes: IssueWrite[];
  rootId: string;
  queued: boolean;
}

interface StartTarget {
  story: Story;
  root: WorkRoot;
  projectId: string;
  byId: Map<string, Issue>;
  derivedById: Record<string, DerivedState>;
}

function resolveStartTarget(storyId: string, issues: Issue[]): StartTarget {
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const current = byId.get(storyId);
  if (current?.kind !== "story") {
    throw new IssueError("validation", `issue "${storyId}" is not a story`);
  }

  const derived = derive(issues);
  assertStoryCanStart(current, byId, derived.byId);

  const rootCandidate = byId.get(current.partOf);
  const root = isWorkRootKind(rootCandidate) ? rootCandidate : undefined;
  if (!root) {
    throw new IssueError(
      "validation",
      `story "${current.id}" does not belong to an implementing work root`,
    );
  }
  if (root.archived) {
    refuseWorkQueueConflict("archived", `work root "${root.title}" is archived`);
  }
  refuseSupersededWorkRoot(root.id, derived.byId);
  refuseWhileOutlineCheckOpen(root.id, derived.byId);

  const projectId = projectContaining(root, byId);
  if (!projectId) {
    throw new IssueError("validation", `work root "${root.id}" has no project`);
  }

  return { story: current, root, projectId, byId, derivedById: derived.byId };
}

/**
 * Archive idle implementing sessions on a root that would release its slot
 * before queueing it for a kicked-off Story. Skips queued, parked, or
 * non-final roots (so refused starts do not mutate sessions) and busy sessions.
 */
function releaseIdleImplementingSessions(
  target: StartTarget,
  issues: Issue[],
  sessions: BusyLookup,
): void {
  const { root, byId, derivedById } = target;
  if (root.workQueuedAt || root.workParkedAt || !workRootPlanIsFinal(root)) {
    return;
  }
  for (const meta of releasableRootSessions(
    { issues, derived: derivedById, byId },
    root.id,
  )) {
    if (!sessions.isBusy(meta.id)) {
      archiveIdleConversation(meta, sessions);
    }
  }
}

function planStartStackedStoryWrites(
  target: StartTarget,
  now: string,
): StartPlan {
  const { story, root, projectId, byId } = target;
  const stampedStory: Story = {
    ...story,
    startRequestedAt: now,
    updatedAt: now,
  };
  const writes: IssueWrite[] = [{ issue: stampedStory }];
  const prospective = new Map(byId);
  prospective.set(stampedStory.id, stampedStory);
  let queued = false;

  const prospectiveIssues = [...prospective.values()];
  const prospectiveDerived = derive(prospectiveIssues);
  if (
    isWorkRootIdle(root, projectId, {
      issues: prospectiveIssues,
      derived: prospectiveDerived.byId,
      byId: prospective,
    })
  ) {
    const stampedRoot = stampWorkRootForQueue(
      root,
      prospectiveIssues,
      prospective,
      now,
      prospectiveDerived.byId,
    );
    writes.push({ issue: stampedRoot });
    prospective.set(stampedRoot.id, stampedRoot);
    queued = true;
  }

  const writtenIds = new Set(writes.map(({ issue }) => issue.id));
  const problems = checkIntegrity([...prospective.values()]).filter((problem) =>
    writtenIds.has(problem.id),
  );
  if (problems.length > 0) {
    throw new IssueError(
      "validation",
      problems.map((problem) => problem.message).join("; "),
    );
  }

  return { writes, rootId: root.id, queued };
}

function readStartedResult(
  storyId: string,
  rootId: string,
  queued: boolean,
): StartStackedStoryResult {
  const story = read(storyId);
  if (story.kind !== "story" || !story.startRequestedAt) {
    throw new IssueError(
      "validation",
      `story "${storyId}" is missing startRequestedAt after start`,
    );
  }
  const root = read(rootId);
  if (!isWorkRootKind(root)) {
    throw new IssueError(
      "validation",
      `issue "${rootId}" is not an implementing work root`,
    );
  }
  return {
    story: { ...story, startRequestedAt: story.startRequestedAt },
    root,
    queued,
  };
}

/**
 * Authorize a stacked Story to start on top of its unmerged, ready-to-land
 * parent by stamping `startRequestedAt`. When its work root is idle, queues
 * the root in the same serialized write using manual enqueue's checks and
 * stamp; when `sessions` is supplied (HTTP), drains the work queue before
 * returning so a free slot starts the root immediately.
 */
export async function startStackedStory(
  storyId: string,
  sessions?: ConversationMessageSessions,
): Promise<StartStackedStoryResult> {
  const { rootId, queued } = await serialize(() => {
    ensureMigrations();
    readIssueOrThrow(storyId);
    const issues = readAll().issues;
    const target = resolveStartTarget(storyId, issues);
    // Only HTTP supplies `sessions`; CLI skips both archival and queue drain.
    if (sessions) {
      releaseIdleImplementingSessions(target, issues, sessions);
    }
    const plan = planStartStackedStoryWrites(target, new Date().toISOString());
    commitIssueBatch(plan.writes, []);
    return { rootId: plan.rootId, queued: plan.queued };
  });

  if (sessions) {
    await drainWorkQueue(sessions);
  }

  return readStartedResult(storyId, rootId, queued);
}
