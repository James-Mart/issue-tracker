import type { CockpitEffortRow } from "@server/services/cockpit-efforts";
import type { DerivedState, IssueRecord } from "@server/schemas";
import { queueStage } from "./queue-view";

/** An Effort and the Project it belongs to. `title` falls back to the id. */
export type EffortRef = { projectId: string; effortId: string; title: string };

/**
 * First Effort, by id, whose run cannot go on until a person acts: a work root
 * paused in its implementing slot (flagged, stopped, or paused by hand), or a
 * work root held at its execution gate. Spans every Project.
 */
export function firstEffortWaitingOnYou(
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
  efforts: readonly CockpitEffortRow[],
): EffortRef | undefined {
  const titles = new Map(efforts.map((row) => [row.id, row.title]));
  const waiting = new Map<string, EffortRef>();
  for (const issue of issues) {
    if (issue.kind !== "root") continue;
    if (queueStage(issue, derived[issue.id], issues, derived) !== "paused") continue;
    waiting.set(issue.effort, {
      projectId: issue.partOf,
      effortId: issue.effort,
      title: titles.get(issue.effort) ?? issue.effort,
    });
  }
  for (const row of efforts) {
    if (!row.asks.some((ask) => ask.kind === "gate")) continue;
    waiting.set(row.id, { projectId: row.partOf, effortId: row.id, title: row.title });
  }
  const [first] = [...waiting.values()].sort((a, b) =>
    a.effortId.localeCompare(b.effortId),
  );
  return first;
}
