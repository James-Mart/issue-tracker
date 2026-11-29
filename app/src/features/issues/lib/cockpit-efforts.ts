import type { CockpitEffortRow } from "@server/services/cockpit-efforts";
import { reviewIssuePath } from "@/features/reviews/lib/links";
import {
  EFFORT_ASK_KINDS,
  type EffortActivity,
  type EffortAsk,
  type EffortAskKind,
} from "./effort-asks";
import { issueChannelPath, issuePath } from "./links";
import type { RailNodeState } from "./rail-state";

export const EFFORT_FILTERS = ["needsYou", "running", "idle", "all"] as const;
export type EffortFilter = (typeof EFFORT_FILTERS)[number];

export const EFFORT_FILTER_LABEL: Record<EffortFilter, string> = {
  needsYou: "Needs you",
  running: "Running",
  idle: "Idle",
  all: "All",
};

export const ASK_GROUP_LABEL: Record<EffortAskKind, string> = {
  planner: "Planner",
  gate: "Gates",
  work: "Work placement",
  review: "Review",
  attention: "Attention",
};

/** Millis for newest-first order. A missing or unparseable stamp sorts last. */
function orderMs(value: string | undefined): number {
  if (value === undefined) return Number.NEGATIVE_INFINITY;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

/** Newest activity first. A missing stamp sorts last. */
export function newestEffortFirst(a: CockpitEffortRow, b: CockpitEffortRow): number {
  const delta = orderMs(b.updatedAt) - orderMs(a.updatedAt);
  if (delta !== 0) return delta;
  return a.id.localeCompare(b.id);
}

/** Newest merge first. A missing merge stamp sorts last. */
export function newestMergeFirst(a: CockpitEffortRow, b: CockpitEffortRow): number {
  const delta = orderMs(b.mergedAt) - orderMs(a.mergedAt);
  if (delta !== 0) return delta;
  return a.id.localeCompare(b.id);
}

export function partitionCockpitEfforts(rows: readonly CockpitEffortRow[]): {
  unmerged: CockpitEffortRow[];
  merged: CockpitEffortRow[];
} {
  const unmerged: CockpitEffortRow[] = [];
  const merged: CockpitEffortRow[] = [];
  for (const row of rows) {
    (row.merged ? merged : unmerged).push(row);
  }
  merged.sort(newestMergeFirst);
  return { unmerged, merged };
}

export function effortFilterCounts(
  unmerged: readonly CockpitEffortRow[],
): Record<EffortFilter, number> {
  const counts: Record<EffortFilter, number> = {
    needsYou: 0,
    running: 0,
    idle: 0,
    all: unmerged.length,
  };
  for (const row of unmerged) counts[row.activity] += 1;
  return counts;
}

export type EffortListGroup = {
  kind: EffortAskKind;
  label: string;
  rows: CockpitEffortRow[];
};

/** Needs-you groups in urgency order, then every other visible row by update time. */
export type EffortListBody = {
  groups: EffortListGroup[];
  rest: CockpitEffortRow[];
};

function groupNeedsYou(rows: readonly CockpitEffortRow[]): {
  groups: EffortListGroup[];
  loose: CockpitEffortRow[];
} {
  const buckets = new Map<EffortAskKind, CockpitEffortRow[]>();
  const loose: CockpitEffortRow[] = [];
  for (const row of rows) {
    const kind = row.asks[0]?.kind;
    if (kind === undefined) {
      loose.push(row);
      continue;
    }
    const list = buckets.get(kind) ?? [];
    list.push(row);
    buckets.set(kind, list);
  }
  const groups = EFFORT_ASK_KINDS.flatMap((kind) => {
    const grouped = buckets.get(kind);
    if (grouped === undefined || grouped.length === 0) return [];
    return [{ kind, label: ASK_GROUP_LABEL[kind], rows: grouped.sort(newestEffortFirst) }];
  });
  return { groups, loose: loose.sort(newestEffortFirst) };
}

export function effortListBody(
  unmerged: readonly CockpitEffortRow[],
  filter: EffortFilter,
): EffortListBody {
  const selected =
    filter === "all" ? [...unmerged] : unmerged.filter((row) => row.activity === filter);
  if (filter === "running" || filter === "idle") {
    return { groups: [], rest: selected.sort(newestEffortFirst) };
  }
  const needsYou: CockpitEffortRow[] = [];
  const rest: CockpitEffortRow[] = [];
  for (const row of selected) {
    (row.activity === "needsYou" ? needsYou : rest).push(row);
  }
  rest.sort(newestEffortFirst);
  const grouped = groupNeedsYou(needsYou);
  return { groups: grouped.groups, rest: [...grouped.loose, ...rest] };
}

export function visibleUnmergedCount(body: EffortListBody): number {
  return body.groups.reduce((count, group) => count + group.rows.length, 0) + body.rest.length;
}

/** Where the ask's action answers it. */
export function effortAskHref(projectId: string, ask: EffortAsk): string {
  if (ask.kind === "planner") return issueChannelPath(projectId, ask.issueId, "planning");
  if (ask.kind === "review") return reviewIssuePath(projectId, ask.issueId);
  return issuePath(projectId, ask.issueId);
}

/** Status disc for a row. Merged rows carry the landed color; the others carry activity. */
export function effortRowDisc(row: {
  activity: EffortActivity;
  merged: boolean;
}): { state: RailNodeState; live: boolean; label: string } {
  if (row.merged) return { state: "merged", live: false, label: "merged" };
  if (row.activity === "needsYou") {
    return { state: "needs-attention", live: false, label: "needs you" };
  }
  if (row.activity === "running") return { state: "in-flight", live: true, label: "running" };
  return { state: "ready", live: false, label: "idle" };
}
