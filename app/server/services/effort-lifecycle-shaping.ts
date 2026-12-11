import type { LifecycleAction } from "../../src/features/issues/lib/effort-lifecycle.js";
import type { RootShapeFacts } from "./proposal-slot-store.js";
import {
  continueRun,
  endedAs,
  lastRunOf,
  type LifecycleSession,
} from "./effort-lifecycle-sessions.js";

export type ShapingStatus = {
  /** At least one proposal slot holds a proposal waiting for Approve. */
  ready: boolean;
  /** A decomposer tied to a proposal slot or post-apply fill is live. */
  running: boolean;
  /**
   * Shaping (shape or fill) stopped without a ready proposal or live shaping
   * run. It is `failed` only when every shaping decomposer ended failed, and
   * `cancelled` otherwise; `session` is the decomposer that stopped last.
   */
  stopped?: { outcome: "failed" | "cancelled"; session: LifecycleSession };
  /**
   * A Retry for each decomposer that stopped without a ready proposal. Each
   * continues that decomposer alone.
   */
  retries: LifecycleAction[];
  /** True while active proposal slots have at least one ready or live slot. */
  suppressesStageFailure: boolean;
};

export const NO_SHAPING: ShapingStatus = {
  ready: false,
  running: false,
  retries: [],
  suppressesStageFailure: false,
};

function openDecomposer(
  sessions: readonly LifecycleSession[],
  conversationId: string | undefined,
): LifecycleSession | undefined {
  if (conversationId === undefined) return undefined;
  return sessions.find(
    (s) =>
      s.id === conversationId && !s.archived && s.outlineRole === "decomposer",
  );
}

function stoppedShaping(
  outcome: "failed" | "cancelled",
  session: LifecycleSession,
  retries: LifecycleAction[] = [continueRun("Retry", session)],
): ShapingStatus {
  return {
    ready: false,
    running: false,
    stopped: { outcome, session },
    retries,
    suppressesStageFailure: false,
  };
}

function shapingStatusFromSlots(
  slots: readonly RootShapeFacts["slots"][number][],
  sessions: readonly LifecycleSession[],
): ShapingStatus {
  const ready = slots.some((slot) => slot.ready);
  const running = slots.some(
    (slot) => openDecomposer(sessions, slot.conversationId)?.live !== undefined,
  );
  // A ready slot's proposal stands however its decomposer's last run ended.
  const unready = slots.flatMap((slot) => {
    const session = slot.ready
      ? undefined
      : openDecomposer(sessions, slot.conversationId);
    return session ? [{ slot: slot.slot, session }] : [];
  });
  const stopped = unready.filter(
    ({ session }) => endedAs(session, "failed") || endedAs(session, "cancelled"),
  );
  // With two proposals, each Retry names the slot whose decomposer it continues.
  // One Retry is the stage's emphasised action, and only once shaping has
  // stopped: a ready or running slot leaves every Retry quiet.
  const retries = stopped.map(({ slot, session }, index) =>
    continueRun(
      slots.length > 1 ? `Retry ${slot}` : "Retry",
      session,
      ready || running || index > 0 ? "quiet" : "primary",
    ),
  );
  if (ready || running) {
    return { ready, running, retries, suppressesStageFailure: true };
  }
  const last = lastRunOf(stopped.map(({ session }) => session));
  if (!last) return NO_SHAPING;
  const everyFailed = unready.every(({ session }) => endedAs(session, "failed"));
  return stoppedShaping(everyFailed ? "failed" : "cancelled", last, retries);
}

function shapingStatusFromFill(
  fillConversationId: string | undefined,
  sessions: readonly LifecycleSession[],
  workRootOwned: readonly LifecycleSession[],
): ShapingStatus {
  const fill = openDecomposer(sessions, fillConversationId);
  if (!fill) return NO_SHAPING;
  if (fill.live !== undefined) {
    return {
      ready: false,
      running: true,
      retries: [],
      suppressesStageFailure: false,
    };
  }
  if (lastRunOf(workRootOwned) !== fill) return NO_SHAPING;
  if (endedAs(fill, "failed")) return stoppedShaping("failed", fill);
  if (endedAs(fill, "cancelled")) return stoppedShaping("cancelled", fill);
  return NO_SHAPING;
}

export function shapingStatusOf<TRoot>(
  openRoot: TRoot | undefined,
  shapeOf: (root: TRoot) => RootShapeFacts,
  sessions: readonly LifecycleSession[],
  workRootOwned: readonly LifecycleSession[],
): ShapingStatus {
  if (!openRoot) return NO_SHAPING;
  const shape = shapeOf(openRoot);
  if (shape.slots.length > 0) {
    return shapingStatusFromSlots(shape.slots, sessions);
  }
  return shapingStatusFromFill(shape.fillConversationId, sessions, workRootOwned);
}
