import { PLACEMENT_FIRST_STEP } from "../../src/features/issues/lib/placement-actions.js";
import { workRootIsActive } from "../../src/features/issues/lib/derived.js";
import {
  redecomposeAnchorId,
  rootsCountedForDecompose,
} from "../../src/features/issues/lib/effort-work.js";
import type { ConversationMeta, Issue } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import type { PlacementChain } from "../schemas/placement-chain.js";
import { effortRoots } from "../scope.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import type { BusyLookup } from "./conversations.js";
import { derive } from "./derive.js";
import { startEffortDecomposition, type DecompositionPlan } from "./effort-decomposition.js";
import { latestOutlineVersion } from "./effort-outline.js";
import {
  decomposerSessionFromEffort,
  effortPlacementHost,
  type EffortDecomposeSession,
  type NewRootShaping,
  type PlacementRequest,
} from "./effort-placement-session.js";
import { IssueError } from "./errors.js";
import { readAll } from "./issues.js";
import { startPlacementChain } from "./placement-chain.js";
import { busyInAnyProcess, refuseRunningCoordinator } from "./source-supersession.js";
import { refuseSupersededWorkRoot } from "./superseded-work-root.js";
import {
  rootCoveredVersion,
  rootOpenCoverageFloor,
  storiesInWorkRoot,
} from "./work-root-coverage.js";
import { requireEffortRoot } from "./work-roots.js";

/**
 * The chain for Update, Reconcile only, or Polish only. The root must be
 * open, not superseded, without a live or starting coordinator run in any
 * process, and behind. An Update's chain carries its shape gate.
 */
function behindRootChain(
  effortId: string,
  rootId: string,
  request: Exclude<PlacementRequest, { action: "redecompose" }>,
  busy: BusyLookup,
): PlacementChain {
  const { action } = request;
  const version = latestOutlineVersion(effortId);
  const { issues } = readAll();
  const root = requireEffortRoot(issues, effortId, rootId);
  const derivedById = derive(issues).byId;
  refuseSupersededWorkRoot(root.id, derivedById);
  refuseRunningCoordinator(root.id, busy);
  const derived = derivedById[root.id];
  if (root.archived || derived?.merged || !derived?.behind) {
    throw new IssueError(
      "validation",
      `work root "${rootId}" is not an open behind work root of effort "${effortId}"`,
    );
  }
  const from = rootOpenCoverageFloor(storiesInWorkRoot(issues, root.id));
  return {
    root: rootId,
    action,
    ...(from !== undefined ? { from } : {}),
    version,
    ...(request.action === "update" ? { shapeGate: request.shapeGate } : {}),
    step: PLACEMENT_FIRST_STEP[action],
  };
}

/** The work roots of `effort` that ready to decompose weighs. */
function effortRootsCountedForDecompose(issues: Issue[], effort: Effort) {
  return rootsCountedForDecompose(effortRoots(issues, effort.id), issues);
}

/**
 * The decomposer a Redecompose of `effort` from `rootId` starts: none of
 * `roots`, the work roots ready to decompose weighs, is active, and the
 * latest outline version is newer than each one covers.
 */
function redecomposeSession(
  effort: Effort,
  rootId: string,
  shaping: NewRootShaping,
  issues: Issue[],
  roots: ReturnType<typeof effortRootsCountedForDecompose>,
): EffortDecomposeSession {
  const version = latestOutlineVersion(effort.id);
  requireEffortRoot(issues, effort.id, rootId);
  const derived = derive(issues).byId;
  let from: number | undefined;
  for (const root of roots) {
    if (workRootIsActive(root, derived[root.id])) {
      throw new IssueError(
        "validation",
        `work root "${root.id}" of effort "${effort.id}" is not merged, archived, or superseded`,
      );
    }
    const rootVersion = rootCoveredVersion(storiesInWorkRoot(issues, root.id));
    if (rootVersion !== undefined && rootVersion >= version) {
      throw new IssueError(
        "validation",
        `work root "${root.id}" already covers outline version ${version} of effort "${effort.id}"`,
      );
    }
    if (rootVersion !== undefined) {
      from = from === undefined ? rootVersion : Math.max(from, rootVersion);
    }
  }
  return {
    ...decomposerSessionFromEffort(effort, version, shaping),
    ...(from !== undefined ? { from } : {}),
    previousRootId: rootId,
  };
}

/**
 * The decomposer `POST /outline/decompose` starts. With no work root that
 * ready to decompose weighs, it is the first decompose; otherwise it
 * redecomposes once none is active. `from`, when sent, must be a saved
 * version before the latest body.
 */
function outlineDecomposePlan(request: NewRootShaping & { from?: number }): DecompositionPlan {
  const { from, ...shaping } = request;
  return (effort, issues) => {
    const version = latestOutlineVersion(effort.id);
    if (from !== undefined && from >= version) {
      throw new IssueError(
        "validation",
        `from ${from} is not before version ${version} of effort "${effort.id}"`,
      );
    }
    const roots = effortRootsCountedForDecompose(issues, effort);
    if (roots.length > 0) {
      return redecomposeSession(effort, redecomposeAnchorId(roots), shaping, issues, roots);
    }
    if (from !== undefined) {
      throw new IssueError(
        "validation",
        `effort "${effort.id}" has no work root for a decompose from version ${from}`,
      );
    }
    return decomposerSessionFromEffort(effort, version, shaping);
  };
}

/**
 * Place the Effort's latest outline version on its work from one work root.
 * Update, Reconcile only, and Polish only need that root open, not
 * superseded, and behind, refuse it with `coordinator-running` while it has a
 * live or starting coordinator run, and run the placement chain through
 * release with the Effort's gates. Update starts at the decomposer, Reconcile
 * only at the reconciler, and Polish only at polish. Update's decomposer
 * proposes the Stories it adds with `shapeGate`. Redecompose needs
 * every root merged, archived, or superseded with the outline ahead of each,
 * and creates a new root for its decomposer to shape with `shapeGate`, beside
 * the secondary decomposer when the request asks for a second proposal.
 * A placement already in progress or a busy decomposition channel is `409`.
 */
export async function placeOutline(
  effortId: string,
  rootId: string,
  request: PlacementRequest,
  sessions: ConversationMessageSessions,
): Promise<{ sessionId: string }> {
  const meta =
    request.action === "redecompose"
      ? await startEffortDecomposition(
          effortId,
          (effort, issues) =>
            redecomposeSession(
              effort,
              rootId,
              request,
              issues,
              effortRootsCountedForDecompose(issues, effort),
            ),
          sessions,
        )
      : await startPlacementChain(
          effortPlacementHost(effortId),
          () => behindRootChain(effortId, rootId, request, busyInAnyProcess(sessions)),
          sessions,
        );
  return { sessionId: meta.id };
}

/**
 * Start the decomposition `POST /outline/decompose` starts on an Effort,
 * shaping a new root as `request` and `outlineDecomposePlan` say.
 */
export function startEffortOutlineDecompose(
  effortId: string,
  request: NewRootShaping & { from?: number },
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  return startEffortDecomposition(effortId, outlineDecomposePlan(request), sessions);
}
