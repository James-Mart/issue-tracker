import { useMemo, useState } from "react";
import type { ProjectEffortRow } from "@server/services/cockpit-efforts";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useProjectEffortsQuery } from "../api/queries";
import type { IssueBackLocationState } from "../lib/issue-back";
import { structureEffortSections } from "../lib/structure-efforts";
import { useIssueUiStore } from "../store/use-issue-ui-store";
import { EffortSummaryRow } from "./effort-summary-row";
import { OverviewNewMenu } from "./overview-new-menu";
import { BucketHeadingToggle } from "./section-heading-toggle";

/** Structure peer: the Project's Efforts, grouped, with Show archived off until enabled. */
export function ProjectStructureSection({ projectId }: { projectId: string }) {
  const showArchived = useIssueUiStore((s) => s.showArchived);
  const setShowArchived = useIssueUiStore((s) => s.setShowArchived);
  const listed = useProjectEffortsQuery(projectId, showArchived);
  const efforts = listed.data?.efforts;
  const sections = useMemo(
    () => (efforts === undefined ? null : structureEffortSections(efforts)),
    [efforts],
  );
  const backState: IssueBackLocationState = {
    issueBackStack: [{ kind: "structure", projectId }],
  };
  const empty =
    sections !== null &&
    sections.efforts.length === 0 &&
    sections.ideas.length === 0 &&
    sections.merged.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Switch
            id="overview-show-archived"
            checked={showArchived}
            onCheckedChange={setShowArchived}
          />
          <Label htmlFor="overview-show-archived" className="cursor-pointer font-normal">
            Show archived
          </Label>
        </div>
        <OverviewNewMenu projectId={projectId} />
      </div>
      {listed.error && !listed.data ? (
        <p className="text-sm text-destructive" data-testid="structure-efforts-error">
          Couldn't load Efforts.
        </p>
      ) : empty ? (
        <p className="px-1 py-8 text-center text-sm text-muted-foreground">No efforts yet.</p>
      ) : sections ? (
        <div className="flex flex-col gap-6">
          <StructureEffortGroup
            id="structure-efforts"
            title="Efforts"
            rows={sections.efforts}
            backState={backState}
          />
          <StructureEffortGroup
            id="structure-ideas"
            title="Ideas"
            rows={sections.ideas}
            backState={backState}
            collapsible
          />
          <StructureEffortGroup
            id="structure-merged"
            title="Merged"
            rows={sections.merged}
            backState={backState}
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
}: {
  id: string;
  title: string;
  rows: readonly ProjectEffortRow[];
  backState: IssueBackLocationState;
  collapsible?: boolean;
}) {
  const [open, setOpen] = useState(true);
  if (rows.length === 0) return null;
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
        <ul id={`${id}-body`} className="mt-1.5 flex list-none flex-col gap-2 p-0">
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
      ) : null}
    </section>
  );
}
