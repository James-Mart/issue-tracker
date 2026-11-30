import { Link } from "react-router-dom";
import type { CockpitEffortRow } from "@server/services/cockpit-efforts";
import { StateIcon } from "@/components/ui/rail";
import { cn } from "@/lib/utils/cn";
import { effortRowDisc } from "../lib/cockpit-efforts";
import type { IssueBackLocationState } from "../lib/issue-back";
import { issuePath } from "../lib/links";
import { EffortArtifactIcons } from "./effort-artifact-icons";

export type EffortSummaryRowModel = CockpitEffortRow & { archived?: boolean };

/** Effort row: status disc, title, optional project name, and artifact icons. */
export function EffortSummaryRow({
  row,
  projectTitle,
  backState,
  testId = "cockpit-effort-row",
  openTestId = "cockpit-effort-open",
}: {
  row: EffortSummaryRowModel;
  projectTitle?: string;
  backState: IssueBackLocationState;
  testId?: string;
  openTestId?: string;
}) {
  const disc = effortRowDisc(row);
  return (
    <li
      data-testid={testId}
      data-effort-id={row.id}
      data-activity={row.activity}
      data-archived={row.archived ? "true" : "false"}
      className={cn(
        "relative rounded-lg border border-border bg-card px-3.5 py-[11px]",
        row.archived && "opacity-60",
      )}
    >
      <Link
        to={issuePath(row.partOf, row.id)}
        state={backState}
        aria-label={row.title}
        data-testid={openTestId}
        className="absolute inset-0 z-0 rounded-lg"
      />
      <div className="pointer-events-none relative z-10 flex flex-col gap-3.5 shell:flex-row shell:items-center shell:justify-between shell:gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-testid="effort-title-line">
          <StateIcon state={disc.state} live={disc.live} label={disc.label} />
          <span className="min-w-0 truncate font-medium text-foreground">{row.title}</span>
          {projectTitle ? (
            <span
              className="max-w-[11rem] shrink-0 truncate font-mono text-[11px] font-normal text-muted-foreground"
              title={projectTitle}
            >
              {projectTitle}
            </span>
          ) : null}
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center justify-end">
          <EffortArtifactIcons artifacts={row.artifacts} phrase="narrow" variant="ghost" />
        </div>
      </div>
    </li>
  );
}
