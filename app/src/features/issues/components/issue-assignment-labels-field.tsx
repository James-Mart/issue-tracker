import type { ProjectLabel } from "@server/schemas";
import { Pencil } from "lucide-react";
import { useUpdateIssue } from "../api/mutations";
import type { LabelAssignableIssue } from "../lib/project-labels";
import {
  LabelAssignmentShell,
  LabelCatalogMenu,
  useLabelAssignment,
} from "./label-assignment";
import { OverviewLabelsRow } from "./overview-labels-row";

export function IssueAssignmentLabelsField({
  issue,
  catalog,
}: {
  issue: LabelAssignableIssue;
  catalog: ProjectLabel[];
}) {
  const update = useUpdateIssue();
  return (
    <AssignmentLabelsField
      labels={issue.labels}
      catalog={catalog}
      onSave={async (labels) => {
        await update.mutateAsync({ id: issue.id, patch: { labels } });
      }}
    />
  );
}

/** Assigned catalog labels with a checklist editor that saves each toggle. */
export function AssignmentLabelsField({
  labels,
  catalog,
  onSave,
}: {
  labels: string[] | undefined;
  catalog: ProjectLabel[];
  onSave: (labels: string[]) => Promise<void>;
}) {
  const { assigned, selected, saving, error, toggle } = useLabelAssignment({
    labels,
    catalog,
    onSave,
  });

  return (
    <LabelAssignmentShell error={error}>
      <OverviewLabelsRow
        catalog={catalog}
        assigned={assigned}
        editTrigger={
          <LabelCatalogMenu
            catalog={catalog}
            selected={selected}
            saving={saving}
            onToggle={toggle}
            icon={Pencil}
          />
        }
      />
    </LabelAssignmentShell>
  );
}
