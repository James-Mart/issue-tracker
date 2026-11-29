import { Archive, ArchiveRestore } from "lucide-react";
import type { IssueRecord } from "@server/schemas";
import { isArchived } from "@server/services/archived-visibility";
import { Button } from "@/components/ui/button";
import { useUpdateIssue } from "../api/mutations";

/** Archive or unarchive a record by id. Tree rows pass `compact`. */
export function ArchiveToggleButton({
  id,
  archived,
  compact = false,
  testId,
  className,
}: {
  id: string;
  archived: boolean;
  compact?: boolean;
  testId?: string;
  className?: string;
}) {
  const update = useUpdateIssue();
  const label = archived ? "Unarchive" : "Archive";

  return (
    <Button
      variant={compact ? "ghost" : "outline"}
      size={compact ? "icon-sm" : "sm"}
      title={label}
      className={className}
      data-testid={testId}
      disabled={update.isPending}
      onClick={(e) => {
        e.stopPropagation();
        update.mutate({
          id,
          patch: { archived: !archived },
        });
      }}
    >
      {archived ? (
        <ArchiveRestore className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
      ) : (
        <Archive className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
      )}
      {compact ? null : label}
    </Button>
  );
}

export function ArchiveIssueButton({
  issue,
  compact = false,
}: {
  issue: IssueRecord;
  compact?: boolean;
}) {
  if (issue.kind === "project") return null;
  return (
    <ArchiveToggleButton
      id={issue.id}
      archived={isArchived(issue)}
      compact={compact}
    />
  );
}
