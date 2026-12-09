import { existsSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { issuesDir } from "../config.js";
import { isWorkRootKind } from "../kind.js";
import type { Issue } from "../schemas.js";
import { derive } from "./derive.js";
import { readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import {
  ensureMigrations,
  readAll,
  readIssueOrThrow,
  serialize,
} from "./issues.js";
import { commitWithPlanGates, type PlanGates } from "./plan-gates.js";
import { clearFillSession } from "./proposal-slot-store.js";
import { forEachOnDiskIssue } from "./scan-disk.js";

const RELEASED_AT_BACKFILL_FLAG = ".released-at-backfilled";

function releasedAtFlagPath(): string {
  return join(issuesDir, RELEASED_AT_BACKFILL_FLAG);
}

export function releasedAtBackfilled(): boolean {
  return existsSync(releasedAtFlagPath());
}

/**
 * One-time: unarchived work roots that predate `releasedAt` and already have a
 * started or merged Story get `releasedAt` set to their `createdAt`, so they
 * no longer read as plan-not-final. Roots whose Stories are all not-started
 * are left for `issue release`. Later calls no-op once the marker exists.
 */
export function ensureReleasedAtBackfilled(
  persistIssue: (issue: Issue) => void,
): void {
  if (releasedAtBackfilled()) return;

  const onDisk = [...forEachOnDiskIssue()];
  const derived = derive(onDisk.map((entry) => entry.issue)).byId;
  for (const { id, issue } of onDisk) {
    if (issue.id !== id || !isWorkRootKind(issue)) continue;
    if (issue.archived || issue.releasedAt !== undefined) continue;
    if ((derived[issue.id]?.rootStatus ?? "todo") === "todo") continue;
    persistIssue({ ...issue, releasedAt: issue.createdAt });
  }

  mkdirSync(issuesDir, { recursive: true });
  writeFileSync(releasedAtFlagPath(), "");
}

/**
 * Mark a work root's plan final from its Effort's plan settings: set
 * `releasedAt`, clear `createdByDecomposition`, lower the root to `manual`
 * when code approval is required, and queue it when the execution gate
 * starts it. When queue checks refuse a root (archived, finished, already
 * queued or parked, holding a slot, or no runnable Story), it stays unqueued.
 * A root that already carries `releasedAt` is left as it is unless `again` is set,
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
    const { createdByDecomposition: _cleared, ...released } = root;
    commitWithPlanGates(
      byId,
      [{ ...released, releasedAt, updatedAt: now }],
      { lowerId: root.id, rootId: root.id },
      effortGatesOf(root.effort),
      now,
    );
    clearFillSession(root);
    return releasedAt;
  });
}

function effortGatesOf(effortId: string): PlanGates {
  const { executionGate, codeApprovalRequired } = readEffort(effortId);
  return { executionGate, codeApprovalRequired };
}
