import { useMemo, useState } from "react";
import type { ProjectEffortRow } from "@server/services/cockpit-efforts";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useProjectEffortsQuery } from "../api/queries";
import type { IssueBackLocationState } from "../lib/issue-back";
import { useStructureArtifactFilters } from "../lib/structure-artifact-filters";
import { structureSectionsForArtifactFilters } from "../lib/structure-efforts";
import { useIssueUiStore } from "../store/use-issue-ui-store";
import { EffortSummaryRow } from "./effort-summary-row";
import { OverviewNewMenu } from "./overview-new-menu";
import { BucketHeadingToggle } from "./section-heading-toggle";
import { StructureArtifactFilterBar } from "./structure-artifact-filter-bar";

const SECTION_EMPTY_LABEL = {
  efforts: "No Efforts match these artifact filters.",
  ideas: "No idea-only Efforts match these filters.",
  merged: "No merged Efforts match these filters.",
} as const;

/** Structure peer: Effort sections filtered by the artifact chips. */
export function ProjectStructureSection({ projectId }: { projectId: string }) {
  const showArchived = useIssueUiStore((s) => s.showArchived);
  const setShowArchived = useIssueUiStore((s) => s.setShowArchived);
  const { filters, cycle } = useStructureArtifactFilters();
  const listed = useProjectEffortsQuery(projectId, showArchived);
  const efforts = listed.data?.efforts;
  const view = useMemo(
    () => (efforts === undefined ? null : structureSectionsForArtifactFilters(efforts, filters)),
    [efforts, filters],
  );
  const backState: IssueBackLocationState = {
    issueBackStack: [{ kind: "structure", projectId }],
  };
  const noEfforts = efforts !== undefined && efforts.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-w-0 items-center gap-2">
        <div
          className="flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto"
          data-testid="structure-filter-line"
        >
          <StructureArtifactFilterBar filters={filters} onCycle={cycle} />
          <div className="flex shrink-0 items-center gap-2">
            <Switch
              id="overview-show-archived"
              checked={showArchived}
              onCheckedChange={setShowArchived}
            />
            <Label
              htmlFor="overview-show-archived"
              className="cursor-pointer whitespace-nowrap font-normal"
            >
              Show archived
            </Label>
          </div>
        </div>
        <OverviewNewMenu projectId={projectId} />
      </div>
      {listed.error && !listed.data ? (
        <p className="text-sm text-destructive" data-testid="structure-efforts-error">
          Couldn't load Efforts.
        </p>
      ) : noEfforts ? (
        <p className="px-1 py-8 text-center text-sm text-muted-foreground">No efforts yet.</p>
      ) : view ? (
        <div className="flex flex-col gap-6">
          <StructureEffortGroup
            id="structure-efforts"
            title="Efforts"
            rows={view.sections.efforts}
            backState={backState}
            showWhenEmpty={view.filtering}
            emptyLabel={SECTION_EMPTY_LABEL.efforts}
          />
          <StructureEffortGroup
            id="structure-ideas"
            title="Ideas"
            rows={view.sections.ideas}
            backState={backState}
            collapsible
            showWhenEmpty={view.filtering}
            emptyLabel={SECTION_EMPTY_LABEL.ideas}
          />
          <StructureEffortGroup
            id="structure-merged"
            title="Merged"
            rows={view.sections.merged}
            backState={backState}
            showWhenEmpty={view.filtering}
            emptyLabel={SECTION_EMPTY_LABEL.merged}
          />
        </div>
      ) : null}
    </div>
  );
}

function StructureEffortGroup({
  id,
  title,
  rows,
  backState,
  collapsible = false,
  showWhenEmpty = false,
  emptyLabel,
}: {
  id: string;
  title: string;
  rows: readonly ProjectEffortRow[];
  backState: IssueBackLocationState;
  collapsible?: boolean;
  showWhenEmpty?: boolean;
  emptyLabel?: string;
}) {
  const [open, setOpen] = useState(true);
  if (rows.length === 0 && !showWhenEmpty) return null;
  const showRows = !collapsible || open;
  return (
    <section aria-labelledby={id} data-testid={id}>
      <BucketHeadingToggle
        id={id}
        label={title}
        count={rows.length}
        {...(collapsible
          ? { expanded: open, onToggle: () => setOpen((current) => !current) }
          : {})}
      />
      {showRows ? (
        <div id={`${id}-body`} className="mt-1.5">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid={`${id}-empty`}>
              {emptyLabel}
            </p>
          ) : (
            <ul className="flex list-none flex-col gap-2 p-0">
              {rows.map((row) => (
                <EffortSummaryRow
                  key={row.id}
                  row={row}
                  backState={backState}
                  testId="structure-effort-row"
                  openTestId="structure-effort-open"
                />
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
