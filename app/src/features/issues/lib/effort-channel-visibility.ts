import type { OutlineMockupStackStatus } from "@server/schemas";
import {
  isOutlineChannel,
  OUTLINE_CHANNELS,
  type OutlineChannel,
} from "./outline-session-role";

export type VisibleEffortChannelsInput = {
  ideaText: string;
  outlineSaved: boolean;
  concludedAt: string | undefined;
  outOfBand: boolean;
  sessionsByChannel: Readonly<Record<OutlineChannel, readonly unknown[]>>;
  mockupStack: Pick<OutlineMockupStackStatus, "phase" | "canRestore" | "authorRun">;
};

function hasSession(
  sessions: VisibleEffortChannelsInput["sessionsByChannel"],
  channel: OutlineChannel,
): boolean {
  return sessions[channel].length > 0;
}

/**
 * A round is bound when this Effort has a Mockups session, or an author run
 * has been stored. `clean` means that file was never written.
 */
function mockupsRoundBound(input: VisibleEffortChannelsInput): boolean {
  return hasSession(input.sessionsByChannel, "mockups") || input.mockupStack.authorRun !== "clean";
}

/**
 * Planning, Decomposition, and Mockups tabs that apply to this Effort, in
 * that order. A channel with any session stays listed, including an archived one.
 */
export function visibleEffortChannels(input: VisibleEffortChannelsInput): OutlineChannel[] {
  const planning =
    input.ideaText.trim().length > 0 ||
    hasSession(input.sessionsByChannel, "planning") ||
    input.outlineSaved;
  const readyToDecompose =
    input.outlineSaved && input.concludedAt !== undefined && !input.outOfBand;
  const decomposition =
    hasSession(input.sessionsByChannel, "decomposition") || readyToDecompose;
  const mockups =
    mockupsRoundBound(input) ||
    input.mockupStack.phase === "live" ||
    input.mockupStack.canRestore;
  const show: Record<OutlineChannel, boolean> = { planning, decomposition, mockups };
  return OUTLINE_CHANNELS.filter((channel) => show[channel]);
}

/**
 * Channel the `tab` param selects among the visible tabs. A missing or hidden
 * param selects the first visible tab, or nothing when no tab is visible.
 */
export function resolveEffortChannelTab(
  requested: string | null,
  visible: readonly OutlineChannel[],
): OutlineChannel | null {
  if (
    requested !== null &&
    isOutlineChannel(requested) &&
    visible.includes(requested)
  ) {
    return requested;
  }
  return visible[0] ?? null;
}
