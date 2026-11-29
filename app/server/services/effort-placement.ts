import {
  PLACEMENT_FIRST_STEP,
  type EffortPlacementAction,
  type PlacementAction,
} from "../../src/features/issues/lib/placement-actions.js";
import { resolveExecutionGate } from "../../src/features/issues/lib/outline-planning-launch.js";
import type { ConversationMeta, Issue } from "../schemas.js";
import type { PlacementChain } from "../schemas/placement-chain.js";
import { effortRoots } from "../scope.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import { derive } from "./derive.js";
import { latestOutlineVersion } from "./effort-outline.js";
import {
  effortPlacementHost,
  startEffortPlacementSession,
} from "./effort-placement-session.js";
import { readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { readAll } from "./issues.js";
import { startPlacementChain } from "./placement-chain.js";
import { requireNoPlacement } from "./placement-host.js";
import {
  rootCoveredVersion,
  rootOpenCoverageFloor,
  storiesInWorkRoot,
} from "./work-root-coverage.js";

type Root = Extract<Issue, { kind: "root" }>;

function requireEffortRoot(issues: Issue[], effortId: string, rootId: string): Root {
  const root = effortRoots(issues, effortId).find((candidate) => candidate.id === rootId);
  if (!root) {
    throw new IssueError(
      "validation",
      `"${rootId}" is not a work root of effort "${effortId}"`,
    );
  }
  return root;
}

/** The chain for Update or Reconcile only. The root must be open and behind. */
function behindRootChain(
  effortId: string,
  rootId: string,
  action: PlacementAction,
): PlacementChain {
  const version = latestOutlineVersion(effortId);
  const { issues } = readAll();
  const root = requireEffortRoot(issues, effortId, rootId);
  const derived = derive(issues).byId[root.id];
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
    step: PLACEMENT_FIRST_STEP[action],
  };
}

/**
 * Redecompose from `rootId`: every work root of the Effort is merged or
 * archived, and the latest outline version is newer than each one covers.
 * The decomposer mints a new root in the Effort.
 */
function startRedecompose(
  effortId: string,
  rootId: string,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  const effort = readEffort(effortId);
  requireNoPlacement("effort", effort.id, effort.placementChain);
  const version = latestOutlineVersion(effortId);
  const { issues } = readAll();
  requireEffortRoot(issues, effortId, rootId);
  const derived = derive(issues).byId;
  let from: number | undefined;
  for (const root of effortRoots(issues, effortId)) {
    if (!root.archived && !derived[root.id]?.merged) {
      throw new IssueError(
        "validation",
        `work root "${root.id}" of effort "${effortId}" is not merged or archived`,
      );
    }
    const rootVersion = rootCoveredVersion(storiesInWorkRoot(issues, root.id));
    if (rootVersion !== undefined && rootVersion >= version) {
      throw new IssueError(
        "validation",
        `work root "${root.id}" already covers outline version ${version} of effort "${effortId}"`,
      );
    }
    if (rootVersion !== undefined) from = Math.max(from ?? rootVersion, rootVersion);
  }
  return startEffortPlacementSession(
    effortId,
    {
      role: "decomposer",
      mode: "redecompose",
      version,
      ...(from !== undefined ? { from } : {}),
      previousRootId: rootId,
      executionGate: resolveExecutionGate(effort.executionGate, effort.codeApprovalRequired),
    },
    sessions,
  );
}

/**
 * Place the Effort's latest outline version on its work from one work root.
 * Update and Reconcile only need that root open and behind, and run the
 * placement chain through polish and release. Redecompose needs every root
 * merged or archived with the outline ahead of each, and mints a new root.
 * A placement already in progress or a busy decomposition channel is `409`.
 */
export async function placeOutline(
  effortId: string,
  rootId: string,
  request: { action: EffortPlacementAction },
  sessions: ConversationMessageSessions,
): Promise<{ sessionId: string }> {
  const { action } = request;
  const meta =
    action === "redecompose"
      ? await startRedecompose(effortId, rootId, sessions)
      : await startPlacementChain(
          effortPlacementHost(effortId),
          () => behindRootChain(effortId, rootId, action),
          sessions,
        );
  return { sessionId: meta.id };
}
