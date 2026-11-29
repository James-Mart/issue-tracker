import type { IssueDetail } from "@server/schemas";
import { IssueBooleanPatchField } from "./issue-boolean-patch-field";

export function IssueLockedField({
  issue,
}: {
  issue: Extract<IssueDetail, { kind: "story" }>;
}) {
  return (
    <IssueBooleanPatchField
      issueId={issue.id}
      checked={issue.locked === true}
      labels={{ on: "on", off: "off" }}
      patchFor={(next) => ({ locked: next })}
      testId="issue-locked-toggle"
    />
  );
}
