import { isWorkRootKind } from "../kind.js";
import { readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import {
  ensureMigrations,
  readAll,
  readIssueOrThrow,
  serialize,
} from "./issues.js";
import { commitWithPlanGates, type PlanGates } from "./plan-gates.js";

/**
 * Mark a work root's plan final from its Effort's plan settings: set
 * `releasedAt`, lower the root to `manual` when code approval is required,
 * and queue it when the execution gate starts it. When queue checks refuse a
 * root (archived, finished, already queued or parked, holding a slot, or no
 * runnable Story), it stays unqueued. A root
 * that already carries `releasedAt` is left as it is unless `again` is set,
 * which reapplies the current gates and keeps the stored timestamp.
 * Resolves to the root's `releasedAt`.
 */
export function releaseWorkRoot(
  id: string,
  options?: { again?: boolean },
): Promise<string> {
  return serialize(() => {
    ensureMigrations();
    const current = readIssueOrThrow(id);
    const { issues } = readAll();
    const byId = new Map(issues.map((issue) => [issue.id, issue]));
    const root = isWorkRootKind(current) ? current : undefined;
    if (!root) {
      throw new IssueError(
        "validation",
        `issue "${id}" is not a work root`,
      );
    }
    if (root.releasedAt && options?.again !== true) return root.releasedAt;

    const now = new Date().toISOString();
    const releasedAt = root.releasedAt ?? now;
    commitWithPlanGates(
      byId,
      [{ ...root, releasedAt, updatedAt: now }],
      { lowerId: root.id, rootId: root.id },
      effortGatesOf(root.effort),
      now,
    );
    return releasedAt;
  });
}

function effortGatesOf(effortId: string): PlanGates {
  const { executionGate, codeApprovalRequired } = readEffort(effortId);
  return { executionGate, codeApprovalRequired };
}
