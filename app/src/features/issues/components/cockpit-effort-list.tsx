import { useState } from "react";
import type { CockpitEffortRow } from "@server/services/cockpit-efforts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import {
  effortFilterCounts,
  effortListBody,
  EFFORT_FILTER_LABEL,
  EFFORT_FILTERS,
  partitionCockpitEfforts,
  visibleUnmergedCount,
  type EffortFilter,
  type EffortListBody,
} from "../lib/cockpit-efforts";
import { COCKPIT_ISSUE_BACK_STATE } from "../lib/issue-back";
import { EffortSummaryRow } from "./effort-summary-row";
import { BucketHeadingToggle } from "./section-heading-toggle";

function EffortRows({
  rows,
  projectTitle,
}: {
  rows: readonly CockpitEffortRow[];
  projectTitle: (projectId: string) => string;
}) {
  return (
    <ul className="flex list-none flex-col gap-2 p-0">
      {rows.map((row) => (
        <EffortSummaryRow
          key={row.id}
          row={row}
          projectTitle={projectTitle(row.partOf)}
          backState={COCKPIT_ISSUE_BACK_STATE}
          showAsk
        />
      ))}
    </ul>
  );
}

function UnmergedBody({
  body,
  projectTitle,
}: {
  body: EffortListBody;
  projectTitle: (projectId: string) => string;
}) {
  return (
    <div className="mt-2 flex flex-col gap-3">
      {body.groups.map((group) => (
        <div key={group.kind}>
          <p className="mb-1.5 font-display text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            {group.label}
          </p>
          <EffortRows rows={group.rows} projectTitle={projectTitle} />
        </div>
      ))}
      {body.rest.length > 0 ? (
        <EffortRows rows={body.rest} projectTitle={projectTitle} />
      ) : null}
    </div>
  );
}

export function CockpitEffortList({
  rows,
  projectTitle,
}: {
  rows: readonly CockpitEffortRow[];
  projectTitle: (projectId: string) => string;
}) {
  const [filter, setFilter] = useState<EffortFilter>("all");
  const [effortsOpen, setEffortsOpen] = useState(true);
  const [mergedOpen, setMergedOpen] = useState(true);
  const { unmerged, merged } = partitionCockpitEfforts(rows);
  const counts = effortFilterCounts(unmerged);
  const body = effortListBody(unmerged, filter);

  return (
    <div className="flex flex-col gap-4" data-testid="cockpit-effort-list">
      <div
        className="flex gap-2 overflow-x-auto"
        data-testid="cockpit-effort-filters"
      >
        {EFFORT_FILTERS.map((key) => {
          const selected = filter === key;
          return (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={selected ? "current" : "outline"}
              aria-pressed={selected}
              data-testid={`cockpit-effort-filter-${key}`}
              className="shrink-0"
              onClick={() => setFilter(key)}
            >
              {EFFORT_FILTER_LABEL[key]}
              <span className={cn("font-mono tabular-nums", selected ? "" : "text-muted-foreground")}>
                {counts[key]}
              </span>
            </Button>
          );
        })}
      </div>
      <section aria-labelledby="cockpit-efforts">
        <BucketHeadingToggle
          id="cockpit-efforts"
          label="Efforts"
          count={visibleUnmergedCount(body)}
          expanded={effortsOpen}
          onToggle={() => setEffortsOpen((open) => !open)}
        />
        {effortsOpen ? (
          <div id="cockpit-efforts-body">
            <UnmergedBody body={body} projectTitle={projectTitle} />
          </div>
        ) : null}
      </section>
      {merged.length > 0 ? (
        <section aria-labelledby="cockpit-efforts-merged">
          <BucketHeadingToggle
            id="cockpit-efforts-merged"
            label="Recently merged"
            count={merged.length}
            expanded={mergedOpen}
            onToggle={() => setMergedOpen((open) => !open)}
          />
          {mergedOpen ? (
            <div id="cockpit-efforts-merged-body" className="mt-2">
              <EffortRows rows={merged} projectTitle={projectTitle} />
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export function CockpitEffortsBlock({
  rows,
  error,
  projectTitle,
}: {
  rows: readonly CockpitEffortRow[];
  error: Error | null;
  projectTitle: (projectId: string) => string;
}) {
  if (error != null && rows.length === 0) {
    return (
      <p className="text-sm text-destructive" data-testid="cockpit-efforts-error">
        Couldn't load Efforts.
      </p>
    );
  }
  return <CockpitEffortList rows={rows} projectTitle={projectTitle} />;
}
