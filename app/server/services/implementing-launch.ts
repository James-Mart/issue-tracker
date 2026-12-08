import { skillPath } from "@/lib/plugin-paths";
import type { ConversationChannel, IssueDetail } from "../schemas.js";

export type ImplementingWorkRoot = Extract<IssueDetail, { kind: "root" }>;

/** Session title for an implementing run on a work root. */
export function implementingSessionTitle(issueTitle: string): string {
  return `Implement ${issueTitle}`;
}

/** First prompt naming the work-root id and skill to load, then any resume note. */
export function implementingSessionMessage(
  issueId: string,
  resumeNote?: string,
): string {
  const message =
    `Work root: \`${issueId}\`. Work it in the issue tracker using the issue-tracker-work skill. ` +
    `Read ${skillPath("issue-tracker-work")} and follow it.`;
  return resumeNote ? `${message}\n\nMessage from the human:\n${resumeNote}` : message;
}

/** Resume prompt for an existing coordinator session from Overview. */
export function implementingResumePrompt(): string {
  return "Resume coordination to complete any unfinished tasks.";
}

export type ImplementingLaunchCopy = {
  title: string;
  detail: string;
  actionLabel: string;
};

/** ShellState copy and primary action label for the implementing empty state. */
export function implementingLaunchCopy(): ImplementingLaunchCopy {
  return {
    title: "No implementing session.",
    detail:
      "Queue this work. It starts when it is next and a slot is free — the coordinator assigns models, spawns implementors and validators, and drives git until the stack is done. Watch and interject here.",
    actionLabel: "Queue",
  };
}

/** True when this issue offers the implementing channel as a work root. */
export function isImplementingWorkRoot(
  channel: ConversationChannel,
  issue: IssueDetail | undefined,
): issue is ImplementingWorkRoot {
  return channel === "implementing" && issue?.kind === "root";
}
