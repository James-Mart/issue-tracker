import type { IssueDetail } from "@server/schemas";
import { kindHas } from "@server/kind";
import { ShellInlineFault } from "@/app/shell-state";
import { useValidationCapturesQuery } from "../api/validation-captures";
import { validationApiPath } from "../lib/attachments";
import { SettingsCard } from "./detail-section";
import { NamedFileGroups } from "./named-file-gallery";

export function IssueValidationSection({ issue }: { issue: IssueDetail }) {
  if (!kindHas(issue.kind, "validationCaptures")) return null;
  return <ValidationCapturesPanel issueId={issue.id} />;
}

function ValidationCapturesPanel({ issueId }: { issueId: string }) {
  const { data, isLoading, error } = useValidationCapturesQuery(issueId);
  const items = data ?? [];

  if (!error && (isLoading || items.length === 0)) return null;

  return (
    <SettingsCard title="Validation" data-testid="validation-section">
      {error ? (
        <ShellInlineFault
          message={error.message}
          hint="Check the server, then retry the list."
        />
      ) : (
        <NamedFileGroups
          items={items}
          hrefFor={(item) => validationApiPath(issueId, item.name)}
        />
      )}
    </SettingsCard>
  );
}
