import type { IssueRecord } from "@server/schemas";
import type { LifecycleWait } from "./effort-lifecycle";

/**
 * The Story a wait names: the Story itself, a flagged Task's Story, or the
 * Story a review covers.
 */
export function waitedStoryId(
  wait: LifecycleWait | undefined,
  byId: ReadonlyMap<string, IssueRecord>,
): string | undefined {
  const issue = wait ? byId.get(wait.issueId) : undefined;
  if (issue?.kind === "story") return issue.id;
  if (issue?.kind === "task") return issue.partOf;
  if (issue?.kind === "review") return issue.story;
  return undefined;
}
