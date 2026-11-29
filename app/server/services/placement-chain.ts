import type { ConversationMessageSessions } from "./conversation-message.js";
import { readConversationMeta } from "./conversations.js";
import { isEffortDirectory } from "./effort-store.js";
import { effortPlacementHost } from "./effort-placement-session.js";
import { IssueError } from "./errors.js";
import { checkIntegrity } from "./integrity.js";
import {
  commitIssueBatch,
  readAll,
  readOutlineOrThrow,
  serialize,
} from "./issues.js";
import { stampedBoardRoots } from "./linked-roots.js";
import { derive } from "./derive.js";
import { startOutlinePlanningSession } from "./outline-planning-session.js";
import {
  placementStepSession,
  requireNoPlacement,
  type PlacementHost,
} from "./placement-host.js";
import { releaseWorkRoot } from "./release-work-root.js";
import type { ConversationMeta, Issue } from "../schemas.js";
import type {
  PlacementAction,
  PlacementChain,
  PlacementStep,
} from "../schemas/placement-chain.js";
import { PLACEMENT_FIRST_STEP } from "../../src/features/issues/lib/placement-actions.js";
import type { TaskingRunOutcome } from "./review-tasking.js";

type OutlineIssue = Extract<Issue, { kind: "outline" }>;

const NEXT_STEP = {
  decomposer: "reconciler",
  reconciler: "polish",
  polish: "release",
} as const satisfies Record<PlacementStep, PlacementStep | "release">;

function samePlacement(
  stored: PlacementChain | undefined,
  expected: PlacementChain,
): boolean {
  if (!stored) return false;
  return (
    stored.root === expected.root &&
    stored.action === expected.action &&
    stored.from === expected.from &&
    stored.version === expected.version
  );
}

function writeOutline(outline: OutlineIssue): void {
  const { issues } = readAll();
  const next = issues.map((issue) => (issue.id === outline.id ? outline : issue));
  const problems = checkIntegrity(next);
  if (problems.length > 0) {
    throw new IssueError(
      "validation",
      problems.map((problem) => problem.message).join("; "),
    );
  }
  commitIssueBatch([{ issue: outline }], []);
}

function outlinePlacementHost(outlineId: string): PlacementHost {
  return {
    kind: "outline",
    id: outlineId,
    readChain: () => readOutlineOrThrow(outlineId).placementChain,
    writeChain: (chain) => {
      const { placementChain: _chain, ...outline } = readOutlineOrThrow(outlineId);
      writeOutline({
        ...outline,
        ...(chain ? { placementChain: chain } : {}),
        updatedAt: new Date().toISOString(),
      });
    },
    startStep: (chain, sessions) =>
      startOutlinePlanningSession(
        { outlineId, ...placementStepSession(chain) },
        sessions,
      ),
  };
}

function placementHostFor(anchorId: string): PlacementHost {
  return isEffortDirectory(anchorId)
    ? effortPlacementHost(anchorId)
    : outlinePlacementHost(anchorId);
}

/** Drop `expected` when it is still the host's chain. Caller holds `serialize()`. */
function clearMatchingChain(host: PlacementHost, expected: PlacementChain): void {
  if (!samePlacement(host.readChain(), expected)) return;
  host.writeChain(undefined);
}

async function clearMatchingChainLater(
  host: PlacementHost,
  expected: PlacementChain,
): Promise<void> {
  await serialize(() => {
    clearMatchingChain(host, expected);
  });
}

/**
 * Store the chain `prepare` returns on the host, then open its first step's
 * session. `prepare` runs in the same store write and refuses a root the
 * action does not apply to. A stored chain or a busy channel is `409`. The
 * chain is cleared when the session does not start.
 */
export async function startPlacementChain(
  host: PlacementHost,
  prepare: () => PlacementChain,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  const chain = await serialize(() => {
    requireNoPlacement(host.kind, host.id, host.readChain());
    const next = prepare();
    host.writeChain(next);
    return next;
  });
  try {
    return await host.startStep(chain, sessions);
  } catch (error) {
    await clearMatchingChainLater(host, chain);
    throw error;
  }
}

/**
 * The root must be an open linked root of the outline and behind its latest
 * body. `from` is that root's stamp.
 */
function requireBehindOpenRoot(outlineId: string, rootId: string): number {
  const { issues } = readAll();
  const derived = derive(issues).byId;
  const root = stampedBoardRoots(issues, derived, false).find(
    (candidate) => candidate.id === rootId && candidate.outlineId === outlineId,
  );
  if (!root || !root.open || !root.behind) {
    throw new IssueError(
      "validation",
      `root "${rootId}" is not an open behind linked root of outline "${outlineId}"`,
    );
  }
  return root.version;
}

/**
 * Start Update or Reconcile only on one root of an outline. A root that is
 * not an open behind linked root is refused.
 */
export function startRootPlacement(
  outlineId: string,
  rootId: string,
  action: PlacementAction,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  return startPlacementChain(
    outlinePlacementHost(outlineId),
    () => ({
      root: rootId,
      action,
      from: requireBehindOpenRoot(outlineId, rootId),
      version: readOutlineOrThrow(outlineId).bodyVersion,
      step: PLACEMENT_FIRST_STEP[action],
    }),
    sessions,
  );
}

/**
 * Advance the host's placement chain when its current step's run ends.
 * `finished` starts the next session, or releases the root after polish.
 * Any other ending clears the chain and leaves the root's stamp as it is.
 * Returns false when this run is not the chain's current step.
 */
export async function classifyPlacementRun(
  conversationId: string,
  outcome: TaskingRunOutcome,
  sessions: ConversationMessageSessions,
): Promise<boolean> {
  let meta: ConversationMeta;
  try {
    meta = readConversationMeta(conversationId);
  } catch (error) {
    if (error instanceof IssueError && error.code === "not_found") return false;
    throw error;
  }
  const role = meta.outlineRole;
  if (role !== "decomposer" && role !== "reconciler" && role !== "polish") {
    return false;
  }
  if (meta.issueId === undefined) return false;
  const host = placementHostFor(meta.issueId);
  const chain = host.readChain();
  if (!chain || chain.step !== role) return false;

  if (outcome.status !== "finished") {
    await clearMatchingChainLater(host, chain);
    return true;
  }

  const next = NEXT_STEP[chain.step];
  if (next === "release") {
    try {
      await releaseWorkRoot(chain.root, { again: true });
    } catch (error) {
      // Placement must not stay live when release fails: the row can start
      // again, and the root's stamp is left as it is.
      console.error(
        `placement release failed for root ${chain.root} on ${host.kind} ${host.id}`,
        error,
      );
    }
    await clearMatchingChainLater(host, chain);
    return true;
  }

  const advanced = await serialize(() => {
    if (!samePlacement(host.readChain(), chain)) return false;
    host.writeChain({ ...chain, step: next });
    return true;
  });
  if (!advanced) return true;

  try {
    await host.startStep({ ...chain, step: next }, sessions);
  } catch (error) {
    // A follow-up that does not start must not leave the chain set, or the
    // row cannot be started again.
    console.error(
      `placement chain on ${host.kind} ${host.id} did not start ${next}`,
      error,
    );
    await clearMatchingChainLater(host, chain);
  }
  return true;
}
