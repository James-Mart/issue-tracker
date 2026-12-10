import type { IssueRecord } from "@server/schemas";
import type { LifecycleWait } from "./effort-lifecycle";

/** The Story a wait names: the flagged Story itself or a flagged Task's Story. */
export function waitedStoryId(
  wait: LifecycleWait | undefined,
  byId: ReadonlyMap<string, IssueRecord>,
): string | undefined {
  const issue = wait ? byId.get(wait.issueId) : undefined;
  if (issue?.kind === "story") return issue.id;
  if (issue?.kind === "task") return issue.partOf;
  return undefined;
}
