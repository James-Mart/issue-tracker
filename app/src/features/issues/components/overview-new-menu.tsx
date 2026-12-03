import { useState } from "react";
import { ChevronDown, GitBranch, Lightbulb, Plus, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NewReviewPicker } from "@/features/reviews/components/new-review-picker";
import { useIssueUiStore } from "../store/use-issue-ui-store";

const NEW_KIND_OPTIONS = [
  { kind: "effort" as const, label: "Effort", parent: "project" as const, icon: Lightbulb },
  { kind: "story" as const, label: "Story", parent: "root" as const, icon: GitBranch },
];

/**
 * Shared toolbar create menu — opens `NewIssueDialog` with a preset kind, or
 * the new review picker. An Effort is preset to this Project; a Story picks
 * one of its work roots.
 */
export function OverviewNewMenu({ projectId }: { projectId: string }) {
  const openNew = useIssueUiStore((s) => s.openNew);
  const [reviewPickerOpen, setReviewPickerOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="shrink-0"
            aria-label="New"
          >
            <Plus className="h-4 w-4" />
            New
            <ChevronDown className="h-3.5 w-3.5 opacity-80" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {NEW_KIND_OPTIONS.map(({ kind, label, parent, icon: Icon }) => (
            <DropdownMenuItem
              key={kind}
              onSelect={() =>
                openNew({
                  presetKind: kind,
                  presetParent: parent === "project" ? projectId : undefined,
                })
              }
            >
              <Icon className="h-4 w-4" />
              New {label.toLowerCase()}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem
            data-testid="new-review-open"
            onSelect={() => setReviewPickerOpen(true)}
          >
            <Shield className="h-4 w-4" />
            New code review
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <NewReviewPicker
        projectId={projectId}
        open={reviewPickerOpen}
        onOpenChange={setReviewPickerOpen}
      />
    </>
  );
}
