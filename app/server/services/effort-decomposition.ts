import type { Effort } from "../schemas/effort.js";
import { outlineChannelForRole, type ConversationMeta, type Issue } from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import {
  createIssueChannelSession,
  refuseIfChannelBusy,
  startFirstPrompt,
} from "./conversations.js";
import { decomposerModels } from "./decomposer-models.js";
import {
  DECOMPOSITION_SLOT,
  decomposerSessionInput,
  type EffortDecomposeSession,
} from "./effort-placement-session.js";
import { readEffort, writeEffort } from "./effort-store.js";
import { errorAfterCommit } from "./errors.js";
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
  update,
} from "./issues.js";
import { requireNoPlacement } from "./placement-host.js";
import { busyInAnyProcess } from "./source-supersession.js";
import { assertStoreWritable } from "./store-read-only.js";
import { assignShapingSession } from "./work-root-proposals.js";
import { decompositionRoot, modelFamily } from "./work-roots.js";

/**
 * The decomposer a decomposition of Effort `effort` starts, read from the
 * store in the write that creates its work root. Throws to refuse the
 * decomposition.
 */
export type DecompositionPlan = (effort: Effort, issues: Issue[]) => EffortDecomposeSession;

/**
 * Create the empty work root a decomposition of Effort `effortId` shapes,
 * named with the primary decomposer's model family. Refused, with nothing
 * written, while a placement chain is stored or an outline channel is busy,
 * and when `plan` refuses.
 */
function createDecompositionRoot(
  effortId: string,
  plan: DecompositionPlan,
  sessions: ConversationMessageSessions,
): Promise<{ rootId: string; session: EffortDecomposeSession }> {
  return serialize(() => {
    assertStoreWritable();
    ensureMigrations();
    const effort = readEffort(effortId);
    requireNoPlacement(effort.id, effort.placementChain);
    refuseIfChannelBusy(
      effort.id,
      outlineChannelForRole("decomposer"),
      busyInAnyProcess(sessions),
    );
    const { issues } = readAll();
    const session = plan(effort, issues);
    const { root, workRootCount } = decompositionRoot(
      effort,
      issues,
      modelFamily(decomposerModels().primary),
      new Date().toISOString(),
    );
    const writes = [{ issue: root }];
    assertWritesKeepIntegrity(writes, issues);
    commitIssueBatch(writes, []);
    writeEffort({ ...effort, workRootCount });
    return { rootId: root.id, session };
  });
}

/**
 * Start the decomposer that shapes work root `rootId`, recorded as its
 * primary slot's decomposer. When it does not start, as when another start
 * took the channel since the work root was created, the empty work root is
 * archived before that failure is thrown.
 */
async function startShapingDecomposer(
  effortId: string,
  rootId: string,
  session: EffortDecomposeSession,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  try {
    const { meta, firstPrompt } = await createIssueChannelSession(
      decomposerSessionInput(readEffort(effortId), session, rootId),
      sessions,
    );
    if (!firstPrompt) {
      throw new Error(`decomposer session "${meta.id}" was created without a prompt`);
    }
    try {
      await assignShapingSession(rootId, DECOMPOSITION_SLOT, meta.id);
    } catch (error) {
      firstPrompt.claim.release();
      throw error;
    }
    const started = await startFirstPrompt(meta.id, firstPrompt, sessions);
    if (!started.ok) throw new Error(started.message);
    return meta;
  } catch (error) {
    try {
      await update(rootId, { archived: true });
    } catch {
      throw errorAfterCommit(error, `work root "${rootId}" was created and is not archived`);
    }
    throw error;
  }
}

/**
 * Start a decomposition of Effort `effortId`: create its empty work root,
 * then start the primary decomposer shaping it. Refused before the work root
 * exists as `createDecompositionRoot` says. Resolves to the decomposer's
 * conversation.
 */
export async function startEffortDecomposition(
  effortId: string,
  plan: DecompositionPlan,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  assertGuestAllowsAgentLaunch(GUEST_REFUSED_CHANNEL_SESSION);
  const { rootId, session } = await createDecompositionRoot(effortId, plan, sessions);
  return startShapingDecomposer(effortId, rootId, session, sessions);
}
