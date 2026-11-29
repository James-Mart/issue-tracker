import { statSync } from "fs";
import type { EffortAsk, EffortActivity } from "../../src/features/issues/lib/effort-asks.js";
import { effortArtifacts, type EffortArtifacts } from "./effort-artifacts.js";
import {
  effortContents,
  effortPulseOn,
  loadEffortBoard,
  type EffortBoard,
  type EffortContents,
} from "./effort-pulse.js";
import { effortIds, effortJsonPath, readEffort } from "./effort-store.js";
import type { Effort } from "../schemas/effort.js";

/**
 * One cockpit row. `updatedAt` is the latest activity stamp. `mergedAt` is the
 * newest Story merge time, present once a Story has one.
 */
export type CockpitEffortRow = {
  id: string;
  title: string;
  partOf: string;
  activity: EffortActivity;
  asks: EffortAsk[];
  artifacts: EffortArtifacts;
  merged: boolean;
  updatedAt: string;
  mergedAt?: string;
};

export type CockpitEffortsResponse = {
  efforts: CockpitEffortRow[];
};

/** Stored stamps are ISO. A value that does not parse is a broken record. */
function timestampMs(value: string): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new Error(`unexpected timestamp "${value}"`);
  return ms;
}

function maxTimestampMs(latest: number, value: string | undefined): number {
  if (value === undefined) return latest;
  const ms = timestampMs(value);
  return ms > latest ? ms : latest;
}

/**
 * Latest activity on the Effort. `effort.json` has no updatedAt; its mtime is
 * the last write of the Effort record. Contained issues and sessions add
 * their own stamps. `mergedAt` is the newest Story merge time.
 */
function activityStamps(
  effort: Effort,
  board: EffortBoard,
  contents: EffortContents,
): { updatedAt: string; mergedAt?: string } {
  let latest = statSync(effortJsonPath(effort.id)).mtimeMs;
  latest = maxTimestampMs(latest, effort.planQueuedAt);
  latest = maxTimestampMs(latest, effort.concludedAt);

  let mergedAt: number | undefined;
  const noteMerged = (value: string | undefined) => {
    if (value === undefined) return;
    const ms = timestampMs(value);
    if (mergedAt === undefined || ms > mergedAt) mergedAt = ms;
  };

  const members = new Set<string>([effort.id]);
  for (const root of contents.roots) {
    members.add(root.id);
    latest = maxTimestampMs(latest, root.updatedAt);
  }
  for (const story of contents.stories) {
    members.add(story.id);
    latest = maxTimestampMs(latest, story.updatedAt);
    noteMerged(story.mergedAt);
  }
  for (const tasks of contents.tasksByStory.values()) {
    for (const task of tasks) {
      members.add(task.id);
      latest = maxTimestampMs(latest, task.updatedAt);
    }
  }
  for (const review of contents.reviews) {
    members.add(review.id);
    latest = maxTimestampMs(latest, review.updatedAt);
  }
  for (const meta of board.metas) {
    if (meta.issueId !== undefined && members.has(meta.issueId)) {
      latest = maxTimestampMs(latest, meta.updatedAt);
    }
  }

  return {
    updatedAt: new Date(latest).toISOString(),
    ...(mergedAt !== undefined ? { mergedAt: new Date(mergedAt).toISOString() } : {}),
  };
}

/** Unarchived Efforts for the cockpit. Archived Efforts stay out; the cockpit has no archived toggle. */
export function listCockpitEfforts(): CockpitEffortRow[] {
  const board = loadEffortBoard();
  const rows: CockpitEffortRow[] = [];
  for (const id of effortIds()) {
    const effort = readEffort(id);
    if (effort.archived) continue;
    const contents = effortContents(board.issues, effort.id);
    const pulse = effortPulseOn(effort, board, contents);
    const stamps = activityStamps(effort, board, contents);
    rows.push({
      id: effort.id,
      title: effort.title,
      partOf: effort.partOf,
      activity: pulse.activity,
      asks: pulse.asks,
      artifacts: effortArtifacts(effort.id),
      merged: pulse.merged,
      updatedAt: stamps.updatedAt,
      ...(stamps.mergedAt !== undefined ? { mergedAt: stamps.mergedAt } : {}),
    });
  }
  return rows;
}
