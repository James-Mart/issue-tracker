import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import type { ProjectLabel } from "@server/schemas";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useIssuePatchAction } from "../hooks/use-issue-patch-action";
import {
  assignmentLabelsEqual,
  resolveAssignedLabels,
  sanitizeAssignmentIds,
  toggleAssignmentId,
} from "../lib/project-labels";
import { ProjectLabelChip } from "./project-label-chip";

/** Selection against the catalog; each toggle saves the full label id list. */
export function useLabelAssignment({
  labels,
  catalog,
  onSave,
}: {
  labels: string[] | undefined;
  catalog: ProjectLabel[];
  onSave: (labels: string[]) => Promise<void>;
}) {
  const { error, saving, run } = useIssuePatchAction();
  const assigned = resolveAssignedLabels(labels, catalog);
  const selected = assigned.map((label) => label.id);

  const toggle = (id: string) => {
    const next = sanitizeAssignmentIds(
      toggleAssignmentId(selected, id),
      catalog,
    );
    if (assignmentLabelsEqual(labels, next)) return;
    void run(() => onSave(next));
  };

  return { assigned, selected, saving, error, toggle };
}

/** Column for an assignment editor and its save error. */
export function LabelAssignmentShell({
  error,
  className,
  children,
}: {
  error: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      {children}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

/**
 * Catalog checklist opened from `icon`.
 * An empty catalog has nothing to assign, so the control is omitted rather
 * than shown disabled.
 */
export function LabelCatalogMenu({
  catalog,
  selected,
  saving,
  onToggle,
  icon: Icon,
}: {
  catalog: ProjectLabel[];
  selected: string[];
  saving: boolean;
  onToggle: (id: string) => void;
  icon: LucideIcon;
}) {
  if (catalog.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0 text-muted-foreground"
          aria-label="Edit labels"
          disabled={saving}
        >
          <Icon className="h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {catalog.map((label) => (
          <DropdownMenuCheckboxItem
            key={label.id}
            checked={selected.includes(label.id)}
            title={label.description}
            disabled={saving}
            onCheckedChange={() => onToggle(label.id)}
            onSelect={(event) => event.preventDefault()}
          >
            <ProjectLabelChip label={label} />
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
