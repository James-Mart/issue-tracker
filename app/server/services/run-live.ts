import { existsSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { z } from "zod";
import { bootId } from "../boot-info.js";
import { conversationsDir } from "../config.js";

const RUN_LIVE_MARKER = "run-live.json";

const runLiveMarkerSchema = z.object({
  pid: z.number().int().positive(),
  bootId: z.string().optional(),
  processStartedAt: z.number().int().nonnegative().optional(),
  /** When the run started. Markers written before this was recorded omit it. */
  startedAt: z.string().optional(),
});

function runLiveMarkerPath(conversationId: string): string {
  return join(conversationsDir, conversationId, RUN_LIVE_MARKER);
}

/** Kernel start time from `/proc/<pid>/stat`, or null when the pid is gone. */
function readProcStartTime(pid: number): number | null {
  let stat: string;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch {
    return null;
  }
  // The comm field is parenthesized and may itself contain spaces and parens,
  // so the numbered fields start after its closing paren.
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const startTime = fields[19];
  if (!startTime) {
    throw new Error(`unparseable /proc/${pid}/stat`);
  }
  return Number(startTime);
}

export function writeRunLiveMarker(conversationId: string, startedAt: string): void {
  const processStartedAt = readProcStartTime(process.pid);
  if (processStartedAt === null) {
    throw new Error(`unreadable process start time for pid ${process.pid}`);
  }
  writeFileSync(
    runLiveMarkerPath(conversationId),
    `${JSON.stringify({ pid: process.pid, bootId, processStartedAt, startedAt })}\n`,
  );
}

export function clearRunLiveMarker(conversationId: string): void {
  rmSync(runLiveMarkerPath(conversationId), { force: true });
}

export function runLiveMarkerExists(conversationId: string): boolean {
  return existsSync(runLiveMarkerPath(conversationId));
}

function isPidLive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw err;
  }
}

/**
 * The conversation's live run, from a run-live marker whose recorded process
 * identity is still live; undefined otherwise. Legacy markers that only store
 * `{ pid }` stay live while that pid is running. New markers also pin the
 * process kernel start time so a reused pid after restart is not treated as
 * live. Does not delete the marker when the run is not live.
 */
export function readLiveRun(conversationId: string): { startedAt?: string } | undefined {
  const path = runLiveMarkerPath(conversationId);
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(
      `unreadable run-live marker at ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `unparseable run-live marker at ${path}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const result = runLiveMarkerSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `unparseable run-live marker at ${path}: ${result.error.message}`,
    );
  }
  const { pid, bootId: markerBootId, processStartedAt, startedAt } = result.data;
  if (!isPidLive(pid)) return undefined;
  if (markerBootId !== undefined) {
    if (processStartedAt === undefined) return undefined;
    if (readProcStartTime(pid) !== processStartedAt) return undefined;
  }
  return startedAt !== undefined ? { startedAt } : {};
}

/** True when {@link readLiveRun} finds a live run. */
export function isRunLive(conversationId: string): boolean {
  return readLiveRun(conversationId) !== undefined;
}
