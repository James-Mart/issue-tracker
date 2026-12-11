import type { LifecycleAction } from "../../src/features/issues/lib/effort-lifecycle.js";
import type { DecomposerSlot } from "../decomposer-slots.js";
import type {
  ConversationChannel,
  LastTurn,
  OutlineSessionRole,
} from "../schemas.js";

/** One conversation the Effort's stages may own. */
export type LifecycleSession = {
  id: string;
  /** Role label the session switcher and wait asks name it by. */
  role: string;
  channel: ConversationChannel;
  outlineRole?: OutlineSessionRole;
  issueId: string;
  archived: boolean;
  createdAt: string;
  lastTurn?: LastTurn;
  live?: { startedAt: string; activity: string };
};

const PLACEMENT_ROLES: ReadonlySet<OutlineSessionRole | undefined> = new Set([
  "decomposer",
  "reconcile",
  "reconciler",
  "polish",
]);

/** Outline owns planning, mockups, the describer, and the outline check; Work root the rest. */
export function ownerOf(session: LifecycleSession): "outline" | "workRoot" {
  if (session.channel === "implementing") return "workRoot";
  return PLACEMENT_ROLES.has(session.outlineRole) ? "workRoot" : "outline";
}

/** Idle and unarchived, with its last turn the agent's. */
export function waitsOnHuman(
  session: LifecycleSession | undefined,
): session is LifecycleSession {
  return (
    session !== undefined &&
    !session.archived &&
    session.live === undefined &&
    session.lastTurn?.end === "agent"
  );
}

export function newestOpen(
  sessions: readonly LifecycleSession[],
  matches: (session: LifecycleSession) => boolean,
): LifecycleSession | undefined {
  for (let i = sessions.length - 1; i >= 0; i--) {
    if (!sessions[i].archived && matches(sessions[i])) return sessions[i];
  }
  return undefined;
}

/** The unarchived session whose run started or ended most recently. */
export function lastRunOf(
  sessions: readonly LifecycleSession[],
): LifecycleSession | undefined {
  const runAt = (session: LifecycleSession) =>
    session.live?.startedAt ?? session.lastTurn?.at ?? session.createdAt;
  let last: LifecycleSession | undefined;
  for (const session of sessions) {
    if (session.archived) continue;
    if (last === undefined || runAt(session) >= runAt(last)) last = session;
  }
  return last;
}

export function endedAs(
  session: LifecycleSession | undefined,
  end: LastTurn["end"],
): session is LifecycleSession {
  return (
    session !== undefined &&
    session.live === undefined &&
    session.lastTurn?.end === end
  );
}

export function openSession(session: LifecycleSession): LifecycleAction {
  return {
    label: `Open ${session.role.toLowerCase()}`,
    tone: "warn",
    destination: { kind: "slide-over", sessionId: session.id },
  };
}

export function continueRun(
  label: "Retry" | "Resume" | `Retry ${DecomposerSlot}`,
  session: LifecycleSession,
  tone: LifecycleAction["tone"] = "primary",
): LifecycleAction {
  return {
    label,
    tone,
    destination: {
      kind: "immediate",
      effect: "continue-run",
      sessionId: session.id,
    },
  };
}

/** Retry after a failed run; Resume after a cancelled one, when `resumable`. */
export function runEndingActions(
  last: LifecycleSession | undefined,
  resumable: (session: LifecycleSession) => boolean,
): { retry: LifecycleAction[]; resume: LifecycleAction[] } {
  return {
    retry: endedAs(last, "failed") ? [continueRun("Retry", last)] : [],
    resume:
      endedAs(last, "cancelled") && resumable(last)
        ? [continueRun("Resume", last)]
        : [],
  };
}

export function workRootOwnedSessions(
  sessions: readonly LifecycleSession[],
  currentRootId: string | undefined,
): LifecycleSession[] {
  return sessions.filter(
    (s) =>
      ownerOf(s) === "workRoot" &&
      (s.channel !== "implementing" || s.issueId === currentRootId),
  );
}

type LiveSession = LifecycleSession & {
  live: NonNullable<LifecycleSession["live"]>;
};

/** The owned live run that started most recently. */
export function newestLiveRun(
  owned: readonly LifecycleSession[],
): LiveSession | undefined {
  let newest: LiveSession | undefined;
  for (const session of owned) {
    if (session.live === undefined) continue;
    if (newest === undefined || session.live.startedAt >= newest.live.startedAt) {
      newest = session as LiveSession;
    }
  }
  return newest;
}
