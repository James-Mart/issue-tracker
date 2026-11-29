import { useState } from "react";
import { Link } from "react-router-dom";
import type { CockpitEffortRow } from "@server/services/cockpit-efforts";
import { StateIcon } from "@/components/ui/rail";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import {
  effortAskHref,
  effortFilterCounts,
  effortListBody,
  effortRowDisc,
  EFFORT_FILTER_LABEL,
  EFFORT_FILTERS,
  partitionCockpitEfforts,
  visibleUnmergedCount,
  type EffortFilter,
  type EffortListBody,
} from "../lib/cockpit-efforts";
import { COCKPIT_ISSUE_BACK_STATE } from "../lib/issue-back";
import { issuePath } from "../lib/links";
import { EffortArtifactIcons } from "./effort-artifact-icons";
import { BucketHeadingToggle } from "./section-heading-toggle";

function EffortRow({
  row,
  projectTitle,
}: {
  row: CockpitEffortRow;
  projectTitle: string;
}) {
  const ask = row.asks[0];
  const disc = effortRowDisc(row);
  return (
    <li
      data-testid="cockpit-effort-row"
      data-effort-id={row.id}
      data-activity={row.activity}
      className="relative rounded-lg border border-border bg-card px-3.5 py-[11px]"
    >
      <Link
        to={issuePath(row.partOf, row.id)}
        state={COCKPIT_ISSUE_BACK_STATE}
        aria-label={row.title}
        data-testid="cockpit-effort-open"
        className="absolute inset-0 z-0 rounded-lg"
      />
      <div className="pointer-events-none relative z-10 flex flex-col gap-3.5 shell:flex-row shell:items-start shell:justify-between">
        <div
          className="flex min-w-0 flex-wrap items-center gap-2"
          data-testid="cockpit-effort-title-line"
        >
          <StateIcon state={disc.state} live={disc.live} label={disc.label} />
          <span className="min-w-0 truncate font-medium text-foreground">{row.title}</span>
          <span
            className="max-w-[11rem] shrink-0 truncate font-mono text-[11px] font-normal text-muted-foreground"
            title={projectTitle}
          >
            {projectTitle}
          </span>
        </div>
        <div className="pointer-events-auto flex flex-col items-start gap-1 shell:items-end">
          <EffortArtifactIcons artifacts={row.artifacts} phrase="narrow" variant="ghost" />
          {ask ? (
            <Link
              to={effortAskHref(row.partOf, ask)}
              state={COCKPIT_ISSUE_BACK_STATE}
              data-testid="cockpit-effort-ask"
              data-ask-kind={ask.kind}
              className="flex max-w-[16rem] flex-col items-start gap-0.5 text-left shell:items-end shell:text-right"
            >
              <span className="text-xs text-muted-foreground">{ask.label}</span>
              <span className="font-display text-[11px] font-semibold uppercase tracking-[0.14em] text-[hsl(var(--current))]">
                {ask.action}
              </span>
            </Link>
          ) : null}
        </div>
      </div>
    </li>
  );
}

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
        <EffortRow key={row.id} row={row} projectTitle={projectTitle(row.partOf)} />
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
