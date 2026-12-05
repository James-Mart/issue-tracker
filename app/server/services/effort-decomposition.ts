import type { DecomposerSlot } from "../decomposer-slots.js";
import type { Effort } from "../schemas/effort.js";
import { outlineChannelForRole, type ConversationMeta, type Issue } from "../schemas.js";
import type { ConversationMessageSessions } from "./conversation-message.js";
import {
  appendErrorEvent,
  createIssueChannelSession,
  refuseIfChannelBusy,
  startFirstPrompt,
  type FirstPrompt,
} from "./conversations.js";
import { decomposerModels } from "./decomposer-models.js";
import {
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
import { assignShapingSessionBeforeStart } from "./work-root-proposals.js";
import { decompositionRoot, modelFamily } from "./work-roots.js";

/**
 * The decomposer a decomposition of Effort `effort` starts, read from the
 * store in the write that creates its work root. Throws to refuse the
 * decomposition.
 */
export type DecompositionPlan = (effort: Effort, issues: Issue[]) => EffortDecomposeSession;

/**
 * Create the empty work root a decomposition of Effort `effortId` shapes,
 * named with the primary decomposer's model family, or with no family when
 * a second proposal leaves the shaping model to Approve. Refused, with
 * nothing written, while a placement chain is stored or an outline channel
 * is busy, and when `plan` refuses.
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
      session.secondProposal ? undefined : modelFamily(decomposerModels().primary),
      new Date().toISOString(),
    );
    const writes = [{ issue: root }];
    assertWritesKeepIntegrity(writes, issues);
    commitIssueBatch(writes, []);
    writeEffort({ ...effort, workRootCount });
    return { rootId: root.id, session };
  });
}

type ShapingSession = { meta: ConversationMeta; firstPrompt: FirstPrompt };

/**
 * Open the decomposer session that shapes `slot` of work root `rootId`,
 * recorded as that slot's decomposer, with its first turn claimed and not
 * started. `beside` is the other slot's session, which stays open and may
 * be busy.
 */
async function openShapingSession(
  effort: Effort,
  rootId: string,
  session: EffortDecomposeSession,
  slot: DecomposerSlot,
  sessions: ConversationMessageSessions,
  beside?: ShapingSession,
): Promise<ShapingSession> {
  const { meta, firstPrompt } = await createIssueChannelSession(
    {
      ...decomposerSessionInput(effort, session, rootId, slot),
      ...(beside ? { beside: beside.meta.id } : {}),
    },
    sessions,
  );
  if (!firstPrompt) {
    throw new Error(`decomposer session "${meta.id}" was created without a prompt`);
  }
  await assignShapingSessionBeforeStart(rootId, slot, meta.id, firstPrompt);
  return { meta, firstPrompt };
}

type ShapingSessions = { primary: ShapingSession; secondary?: ShapingSession };

/**
 * Open the session of each decomposer that shapes work root `rootId`: the
 * primary, and with `session.secondProposal` the secondary beside it on the
 * same channel. Both exist before either turn starts. A secondary that
 * cannot be opened releases the primary's claimed turn.
 */
async function openShapingSessions(
  effortId: string,
  rootId: string,
  session: EffortDecomposeSession,
  sessions: ConversationMessageSessions,
): Promise<ShapingSessions> {
  const effort = readEffort(effortId);
  const primary = await openShapingSession(effort, rootId, session, "primary", sessions);
  if (!session.secondProposal) return { primary };
  try {
    const secondary = await openShapingSession(
      effort,
      rootId,
      session,
      "secondary",
      sessions,
      primary,
    );
    return { primary, secondary };
  } catch (error) {
    primary.firstPrompt.claim.release();
    throw error;
  }
}

/** Start the primary's first turn. When it does not start, the secondary's claimed turn is released unstarted. */
async function startPrimaryDecomposer(
  { primary, secondary }: ShapingSessions,
  sessions: ConversationMessageSessions,
): Promise<void> {
  try {
    const started = await startFirstPrompt(primary.meta.id, primary.firstPrompt, sessions);
    if (!started.ok) throw new Error(started.message);
  } catch (error) {
    secondary?.firstPrompt.claim.release();
    throw error;
  }
}

/**
 * Start the secondary decomposer once the primary is running. A start that
 * fails is that slot's failure alone: it is recorded on the secondary's
 * conversation, and the primary's run and the work root stay as they are.
 */
async function startSecondaryDecomposer(
  secondary: ShapingSession,
  sessions: ConversationMessageSessions,
): Promise<void> {
  try {
    // An `ok: false` result needs nothing here: the start wrote that failure
    // to the conversation as an error event. Only a thrown one is unrecorded.
    await startFirstPrompt(secondary.meta.id, secondary.firstPrompt, sessions);
  } catch (error) {
    await appendErrorEvent(
      secondary.meta.id,
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * Start the decomposers that shape work root `rootId`, each recorded as its
 * slot's decomposer. When a session cannot be opened or the primary does
 * not start, as when another start took the channel since the work root was
 * created, no decomposer runs and the empty work root is archived before
 * that failure is thrown. Resolves to the primary's conversation.
 */
async function startShapingDecomposers(
  effortId: string,
  rootId: string,
  session: EffortDecomposeSession,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  let opened: ShapingSessions;
  try {
    opened = await openShapingSessions(effortId, rootId, session, sessions);
    await startPrimaryDecomposer(opened, sessions);
  } catch (error) {
    try {
      await update(rootId, { archived: true });
    } catch {
      throw errorAfterCommit(error, `work root "${rootId}" was created and is not archived`);
    }
    throw error;
  }
  if (opened.secondary) await startSecondaryDecomposer(opened.secondary, sessions);
  return opened.primary.meta;
}

/**
 * Start a decomposition of Effort `effortId`: create its empty work root,
 * then start the primary decomposer shaping it, and the secondary beside it
 * when the plan asks for a second proposal. Refused before the work root
 * exists as `createDecompositionRoot` says. Resolves to the primary
 * decomposer's conversation.
 */
export async function startEffortDecomposition(
  effortId: string,
  plan: DecompositionPlan,
  sessions: ConversationMessageSessions,
): Promise<ConversationMeta> {
  assertGuestAllowsAgentLaunch(GUEST_REFUSED_CHANNEL_SESSION);
  const { rootId, session } = await createDecompositionRoot(effortId, plan, sessions);
  return startShapingDecomposers(effortId, rootId, session, sessions);
}
