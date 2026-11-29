import type { Effort } from "../schemas/effort.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { startEffortPlanningSession } from "./effort-planning-session.js";
import { effortIds, readEffort } from "./effort-store.js";
import { clearEffortPlanQueuedAt } from "./efforts.js";
import { IssueError } from "./errors.js";
import { appendComment } from "./issues.js";

/** An Effort waiting for the launcher to start auto-plan. */
export type QueuedPlan = {
  id: string;
  planQueuedAt: string;
  start: (sessions: ConversationMessageSessions) => Promise<void>;
  dequeue: () => Promise<void>;
};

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

/** Efforts carrying planQueuedAt, oldest first. */
export function queuedPlans(): QueuedPlan[] {
  const queued = queuedEfforts().map((effort) => ({
    id: effort.id,
    planQueuedAt: effort.planQueuedAt!,
    start: async (sessions: ConversationMessageSessions) => {
      await startEffortPlanningSession(effort.id, {}, sessions);
    },
    dequeue: () => clearEffortPlanQueuedAt(effort.id),
  }));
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

/** Start each queued plan in order, noting a failed start on its Effort. */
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
