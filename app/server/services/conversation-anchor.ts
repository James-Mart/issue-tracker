import { OUTLINE_CHANNELS } from "../../src/features/issues/lib/outline-session-role.js";
import { channelForIssue, offersOutlineChannels, offersReviewChannel } from "../kind.js";
import type { ConversationChannel } from "../schemas.js";
import { isEffortDirectory, readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { readIssueOrThrow } from "./issues.js";

/**
 * Check the issue + channel a new conversation anchors to. Both or neither
 * are set, and the issue or Effort must offer the channel.
 */
export function validateAnchor(
  issueId: string | undefined,
  channel: ConversationChannel | undefined,
): { issueId: string; channel: ConversationChannel } | undefined {
  const hasIssueId = issueId !== undefined;
  const hasChannel = channel !== undefined;
  if (!hasIssueId && !hasChannel) return undefined;
  if (hasIssueId !== hasChannel) {
    throw new IssueError(
      "validation",
      hasIssueId
        ? "channel is required when issueId is set"
        : "issueId is required when channel is set",
    );
  }
  const offered = channelsOfferedBy(issueId!);
  if (offered.length === 0) {
    throw new IssueError(
      "validation",
      `issue "${issueId}" does not offer a channel`,
    );
  }
  if (!offered.includes(channel!)) {
    throw new IssueError(
      "validation",
      `channel "${channel}" is not offered by issue "${issueId}"`,
    );
  }
  return { issueId: issueId!, channel: channel! };
}

/** An Effort holds an outline, so it offers every outline channel. */
function channelsOfferedBy(anchorId: string): ConversationChannel[] {
  if (isEffortDirectory(anchorId)) return [...OUTLINE_CHANNELS];
  const issue = readIssueOrThrow(anchorId);
  const parentKind =
    issue.kind === "story" ? readIssueOrThrow(issue.partOf).kind : undefined;
  const primary =
    issue.kind === "story"
      ? channelForIssue(issue, parentKind!)
      : channelForIssue(issue);
  const channels: ConversationChannel[] = [];
  if (primary) channels.push(primary);
  if (offersOutlineChannels(issue)) {
    channels.push(...OUTLINE_CHANNELS.filter((channel) => channel !== primary));
  }
  if (offersReviewChannel(issue)) channels.push("review");
  return channels;
}

/** Title of the issue or Effort a session anchors to. */
export function anchorTitle(anchorId: string): string {
  if (isEffortDirectory(anchorId)) return readEffort(anchorId).title;
  return readIssueOrThrow(anchorId).title;
}
