import { rootReleasesImplementingSlot } from "../../src/features/issues/lib/derived.js";
import type { ConversationMeta, Issue, IssuesResponse } from "../schemas.js";
import { listIndexedConversationMetas } from "./conversation-meta-index.js";
import { IssueError } from "./errors.js";
import { projectContaining } from "./subtree.js";
import { isWorkRootKind } from "../kind.js";
import type { RootIssue } from "./work-root-record.js";

export type WorkRoot = RootIssue;

export type SlotSnapshot = Pick<IssuesResponse, "issues" | "derived"> & {
  byId: Map<string, Issue>;
};

type OpenSession = { meta: ConversationMeta; root: WorkRoot };

function isOpenImplementingMeta(meta: ConversationMeta): boolean {
  return !meta.archived && meta.channel === "implementing";
}

export function hasOpenImplementingSession(): boolean {
  return listIndexedConversationMetas().some(isOpenImplementingMeta);
}

/** Non-archived `implementing` sessions, each with the work root it anchors on. */
function openSessions(byId: Map<string, Issue>): OpenSession[] {
  const open: OpenSession[] = [];
  for (const meta of listIndexedConversationMetas()) {
    if (!isOpenImplementingMeta(meta) || !meta.issueId) continue;
    const root = byId.get(meta.issueId);
    if (!isWorkRootKind(root)) continue;
    open.push({ meta, root });
  }
  return open;
}

/** True when `root` is neither finished nor lacking a runnable Story. */
export function rootCanHoldImplementingSlot(
  root: WorkRoot,
  issues: Issue[],
  derived: SlotSnapshot["derived"],
): boolean {
  return !rootReleasesImplementingSlot(root, issues, derived);
}

function countsAsOpenSlot(
  root: WorkRoot,
  projectId: string,
  issues: Issue[],
  derived: SlotSnapshot["derived"],
  byId: Map<string, Issue>,
): boolean {
  if (root.archived || projectContaining(root, byId) !== projectId) return false;
  return rootCanHoldImplementingSlot(root, issues, derived);
}

/**
 * Ids of the Project's work roots holding a slot.
 * A non-archived `implementing` session on a root that is not archived, not
 * parked, not finished, and has a runnable Story holds one. So does a
 * still-queued root with `needsAttention` under the same conditions: a failed
 * start stays among the active slots until that flag is cleared. `workParkedAt`
 * frees the slot while the session stays.
 */
export function slotHoldingRootIds(
  projectId: string,
  { issues, derived, byId }: SlotSnapshot,
): Set<string> {
  const openByRoot = new Set(openSessions(byId).map(({ root }) => root.id));
  const held = new Set<string>();
  for (const issue of issues) {
    if (!isWorkRootKind(issue)) continue;
    if (issue.workParkedAt) continue;
    const queuedAttention = Boolean(issue.workQueuedAt) && issue.needsAttention;
    if (!openByRoot.has(issue.id) && !queuedAttention) continue;
    if (countsAsOpenSlot(issue, projectId, issues, derived, byId)) {
      held.add(issue.id);
    }
  }
  return held;
}

/** True when a non-archived implementing session on `rootId` has a live turn. */
export function implementingTurnIsLive(
  rootId: string,
  sessions: { getActiveRun(conversationId: string): unknown },
): boolean {
  return listIndexedConversationMetas().some(
    (meta) =>
      !meta.archived &&
      meta.channel === "implementing" &&
      meta.issueId === rootId &&
      sessions.getActiveRun(meta.id) !== undefined,
  );
}

/**
 * Non-archived `implementing` sessions on work roots that release their slot
 * (finished or `hasRunnableStory` is false). When `rootId` is given, limits
 * the result to that root.
 */
export function releasableRootSessions(
  { issues, derived, byId }: SlotSnapshot,
  rootId?: string,
): ConversationMeta[] {
  return openSessions(byId)
    .filter(
      ({ root }) =>
        (rootId === undefined || root.id === rootId) &&
        rootReleasesImplementingSlot(root, issues, derived),
    )
    .map(({ meta }) => meta);
}

/**
 * Refuse a new `implementing` session on `rootId` when the Project's held
 * slots already reach `maxImplementingRuns`. A root that holds a slot may
 * replace its own session.
 */
export function refuseIfNoFreeSlot(
  projectId: string,
  rootId: string,
  { issues, derived }: Pick<IssuesResponse, "issues" | "derived">,
): void {
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const project = byId.get(projectId);
  if (project?.kind !== "project") {
    throw new IssueError("not_found", `unknown project "${projectId}"`);
  }
  const held = slotHoldingRootIds(projectId, { issues, derived, byId });
  if (held.has(rootId) || held.size < project.maxImplementingRuns) return;
  throw new IssueError(
    "no-free-slot",
    `${project.title} has no free implementing slot (maxImplementingRuns ${project.maxImplementingRuns})`,
  );
}
