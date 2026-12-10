import { outlineChannelForRole } from "../../src/features/issues/lib/outline-session-role.js";
import type { DerivedState, Issue } from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { refuseIfChannelBusy } from "./conversations.js";
import type { RetainedWorktree } from "./deletion.js";
import { derive } from "./derive.js";
import { startShapingDecomposers } from "./effort-decomposition.js";
import {
  deriveSessionFromEffort,
  type EffortDeriveSession,
  type NewRootShaping,
} from "./effort-placement-session.js";
import { readEffort, writeEffort } from "./effort-store.js";
import { refuseConflict } from "./errors.js";
import {
  assertGuestAllowsAgentLaunch,
  GUEST_REFUSED_CHANNEL_SESSION,
} from "./guest-agent-launch.js";
import {
  assertWritesKeepIntegrity,
  commitIssueBatch,
  ensureMigrations,
  readAll,
  serialize,
} from "./issues.js";
import { requireNoPlacement } from "./placement-host.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import {
  archiveSupersededCoordinators,
  busyInAnyProcess,
  planSourceDeparture,
  requireActiveSource,
} from "./source-supersession.js";
import { assertStoreWritable } from "./store-read-only.js";
import { derivedShapeCoverage, finishedOpenStories } from "./work-root-coverage.js";
import type { RootIssue } from "./work-root-record.js";
import { decompositionRoot, requireEffortRoot } from "./work-roots.js";
import { attemptStoryWorktreeRemoval } from "./worktree.js";

type Story = Extract<Issue, { kind: "story" }>;

/**
 * Refuse a source that is archived, merged, or superseded by an unarchived
 * derived work root, or that holds no finished unmerged Story. Resolves to
 * those Stories, the change the derived work root reshapes.
 */
function requireDerivableSource(
  source: RootIssue,
  issues: Issue[],
  derived: Record<string, DerivedState>,
): Story[] {
  requireActiveSource(source, derived);
  const reshaped = finishedOpenStories(issues, source.id);
  if (reshaped.length === 0) {
    refuseConflict(
      "no-finished-story",
      `work root "${source.id}" has no finished unmerged Story`,
    );
  }
  return reshaped;
}

/**
 * Mint the derived work root and supersede its source in one write. Resolves
 * to the derived work root's id, the decomposer start that shapes it, and the
 * source's Stories that record a worktree.
 */
function mintDerivedWorkRoot(
  effortId: string,
  sourceRootId: string,
  shaping: NewRootShaping,
  sessions: ConversationMessageSessions,
): Promise<{ rootId: string; session: EffortDeriveSession; checkouts: string[] }> {
  return serialize(() => {
    assertStoreWritable();
    ensureMigrations();
    const effort = readEffort(effortId);
    const { issues } = readAll();
    const source = requireEffortRoot(issues, effortId, sourceRootId);
    const derived = derive(issues).byId;
    const reshaped = requireDerivableSource(source, issues, derived);

    const now = new Date().toISOString();
    const busy = busyInAnyProcess(sessions);
    const supersession = planSourceDeparture(source, issues, derived, now, busy);
    refuseIfChannelBusy(effort.id, outlineChannelForRole("decomposer"), busy);
    requireNoPlacement(effort.id, effort.placementChain);

    const session = deriveSessionFromEffort(
      effort,
      source.id,
      derivedShapeCoverage(reshaped),
      shaping,
    );
    const { root: derivedRoot, workRootCount } = decompositionRoot(
      effort,
      issues,
      shaping.secondProposal,
      now,
      source,
    );
    const writes = [
      ...supersession.writes,
      { issue: derivedRoot },
    ];
    assertWritesKeepIntegrity(writes, issues);

    archiveSupersededCoordinators(supersession);
    commitIssueBatch(writes, []);
    writeEffort({ ...effort, workRootCount });
    const checkouts = issues
      .filter(
        (issue) =>
          issue.kind === "story" && issue.partOf === source.id && issue.worktreePath !== undefined,
      )
      .map((story) => story.id);
    return { rootId: derivedRoot.id, session, checkouts };
  });
}

/**
 * Attempt the automatic worktree removal on each of `storyIds`, keeping their
 * branches. Resolves to the checkouts left on disk. The derive already
 * committed, so a removal that fails is logged rather than thrown.
 */
async function removeSourceWorktrees(storyIds: readonly string[]): Promise<RetainedWorktree[]> {
  const retained: RetainedWorktree[] = [];
  for (const storyId of storyIds) {
    try {
      const result = await attemptStoryWorktreeRemoval(storyId);
      if (result.outcome === "retained") retained.push({ id: storyId, path: result.path });
    } catch (err) {
      console.error(`source worktree removal failed for story ${storyId}:`, err);
    }
  }
  return retained;
}

/**
 * Derive an empty work root from `sourceRootId`, the active work root of
 * Effort `effortId`, and supersede that source, in one write, then start the
 * primary decomposer shaping it with `shaping.shapeGate`, and the secondary
 * beside it with `shaping.secondProposal`. The derived work root names its
 * source, copies the source's merge base and merge policy, and takes the
 * Effort's next work root id with the primary decomposer's model family, or
 * with no family when a second proposal leaves the shaping model to Approve.
 * The source leaves the work queue and its idle coordinator sessions are
 * archived, which gives up its implementing slot; its branches and pull
 * requests stay as they are. Once the primary decomposer starts, each source
 * Story's worktree gets the automatic removal, which keeps a checkout with
 * uncommitted changes, unpushed commits, or a lock.
 *
 * Refused, with nothing written, when the Project has no workspace, as a
 * guest, and with a `conflict` naming the reason when the source is
 * archived, merged, or superseded, holds no finished unmerged Story, or has a
 * live or starting coordinator run, while any of the Effort's outline
 * channels is busy, and while a placement chain is stored. A decomposer that
 * does not start leaves the derived work root archived, as
 * `startShapingDecomposers` says, and every source worktree in place.
 * Resolves to the derived work root's id and the source worktrees retained.
 */
export async function deriveWorkRoot(
  effortId: string,
  sourceRootId: string,
  shaping: NewRootShaping,
  sessions: ConversationMessageSessions,
): Promise<{ id: string; retainedWorktrees: RetainedWorktree[] }> {
  requireProjectWorkspace(readEffort(effortId).partOf);
  assertGuestAllowsAgentLaunch(GUEST_REFUSED_CHANNEL_SESSION);
  const { rootId, session, checkouts } = await mintDerivedWorkRoot(
    effortId,
    sourceRootId,
    shaping,
    sessions,
  );
  await startShapingDecomposers(effortId, rootId, session, sessions);
  return { id: rootId, retainedWorktrees: await removeSourceWorktrees(checkouts) };
}
