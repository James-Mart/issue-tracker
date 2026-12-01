import { FIELD_LABELS } from "@server/fields";
import type { ProjectLabel } from "@server/schemas";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useSaveEffort } from "../hooks/use-save-effort";
import {
  LabelAssignmentShell,
  LabelCatalogMenu,
  useLabelAssignment,
} from "./label-assignment";
import { MetaFieldActions } from "./meta-row";
import { ProjectLabelChip } from "./project-label-chip";

/** Where the operator assigns an Effort's labels and sees whether code approval is required. */
export function EffortHeaderLabelRow({
  effortId,
  labels,
  catalog,
  codeApprovalRequired,
}: {
  effortId: string;
  labels: string[] | undefined;
  catalog: ProjectLabel[];
  codeApprovalRequired: boolean;
}) {
  const save = useSaveEffort(effortId);
  const { assigned, selected, saving, error, toggle } = useLabelAssignment({
    labels,
    catalog,
    onSave: (next) => save({ labels: next }),
  });

  if (
    assigned.length === 0 &&
    catalog.length === 0 &&
    !codeApprovalRequired &&
    !error
  ) {
    return null;
  }

  return (
    <LabelAssignmentShell error={error} className="mt-2">
      <div data-testid="effort-header-labels">
        <MetaFieldActions>
          {assigned.map((label) => (
            <ProjectLabelChip key={label.id} label={label} />
          ))}
          <LabelCatalogMenu
            catalog={catalog}
            selected={selected}
            saving={saving}
            onToggle={toggle}
            icon={Plus}
          />
          {codeApprovalRequired ? (
            <Badge variant="secondary" data-testid="effort-code-approval">
              {FIELD_LABELS.codeApprovalRequired}
            </Badge>
          ) : null}
        </MetaFieldActions>
      </div>
    </LabelAssignmentShell>
  );
}
