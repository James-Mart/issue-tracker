import type { Issue } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import {
  planningSessionMessage,
  planningSessionModel,
  planningSessionTitle,
} from "../../src/features/issues/lib/planning-launch.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { startIssueChannelSession } from "./conversations.js";
import { startEffortPlanningSession } from "./effort-planning-session.js";
import { effortIds, readEffort } from "./effort-store.js";
import { clearEffortPlanQueuedAt } from "./efforts.js";
import { IssueError } from "./errors.js";
import { appendComment, update } from "./issues.js";

type QueuedIdea = Extract<Issue, { kind: "idea" }>;

/** An Idea or Effort waiting for the launcher to start auto-plan. */
export type QueuedPlan = {
  id: string;
  planQueuedAt: string;
  start: (sessions: ConversationMessageSessions) => Promise<void>;
  dequeue: () => Promise<void>;
};

function isQueuedIdea(issue: Issue): issue is QueuedIdea {
  return (
    issue.kind === "idea" &&
    Boolean(issue.planQueuedAt) &&
    Boolean(issue.stakeholder)
  );
}

function isQueuedEffort(effort: Effort): boolean {
  return Boolean(effort.planQueuedAt) && Boolean(effort.stakeholder);
}

/**
 * effort.json is hand-editable, so a malformed one is logged and skipped
 * rather than stalling every Project's queue.
 */
function queuedEfforts(): Effort[] {
  return effortIds().flatMap((id) => {
    try {
      const effort = readEffort(id);
      return isQueuedEffort(effort) ? [effort] : [];
    } catch (err) {
      if (!(err instanceof IssueError) || err.code !== "validation") throw err;
      console.error(`plan queue: skipping effort "${id}": ${err.message}`);
      return [];
    }
  });
}

async function startQueuedIdea(
  idea: QueuedIdea,
  sessions: ConversationMessageSessions,
): Promise<void> {
  const stakeholder = idea.stakeholder!;
  await startIssueChannelSession(
    {
      projectId: idea.partOf,
      title: planningSessionTitle(idea.title),
      model: planningSessionModel(stakeholder, stakeholder),
      issueId: idea.id,
      channel: "planning",
      message: planningSessionMessage(idea.id, stakeholder),
    },
    sessions,
  );
}

/** Ideas in `issues` and Efforts carrying planQueuedAt, oldest first. */
export function queuedPlans(issues: Issue[]): QueuedPlan[] {
  const ideas = issues.filter(isQueuedIdea).map((idea) => ({
    id: idea.id,
    planQueuedAt: idea.planQueuedAt!,
    start: (sessions: ConversationMessageSessions) => startQueuedIdea(idea, sessions),
    dequeue: async () => {
      await update(idea.id, { planQueuedAt: null });
    },
  }));
  const efforts = queuedEfforts().map((effort) => ({
    id: effort.id,
    planQueuedAt: effort.planQueuedAt!,
    start: async (sessions: ConversationMessageSessions) => {
      await startEffortPlanningSession(effort.id, {}, sessions);
    },
    dequeue: () => clearEffortPlanQueuedAt(effort.id),
  }));
  const queued = [...ideas, ...efforts];
  queued.sort((a, b) => a.planQueuedAt.localeCompare(b.planQueuedAt));
  return queued;
}

async function noteAutoPlanFailure(
  plan: QueuedPlan,
  message: string,
): Promise<void> {
  await plan.dequeue();
  await appendComment(plan.id, {
    role: "launcher",
    body: `Auto-plan failed to start: ${message}`,
  });
}

/** Start each queued plan in order, noting a failed start on its Idea or Effort. */
export async function drainPlanQueue(
  plans: QueuedPlan[],
  sessions: ConversationMessageSessions,
): Promise<void> {
  for (const plan of plans) {
    try {
      await plan.start(sessions);
      await plan.dequeue();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await noteAutoPlanFailure(plan, message);
    }
  }
}
