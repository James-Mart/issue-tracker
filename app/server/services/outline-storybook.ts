import { randomUUID } from "node:crypto";
import { isEffortDirectory, requireEffortDirectory } from "./effort-store.js";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isSlugSafe } from "../slug.js";
import { ensureChildReaper } from "./child-reaper.js";
import { assertPluginAppManifestClean } from "./mockup-app-manifest.js";
import {
  currentProcessHolder,
  leaseOutlineId,
  liveLeases,
  outlineMockupsRoot,
  outlineStorybookDir,
  outlineStorybookLogPath,
  readOutlineStorybookState,
  removeLease,
  removeOutlineStorybookState,
  replayTreeDir,
  withOutlineMockupsLock,
  writeLease,
  writeOutlineStorybookState,
  type OutlineLease,
  type OutlineStorybookState,
} from "./outline-mockup-store.js";
import { MockupCommandFailure, prepareReplayTreeForServe } from "./outline-replay-tree.js";
import {
  isRecordedProcessLive,
  outlineStorybookBase,
  pickFreePort,
  reportStorybookHeapLimit,
  spawnStorybook,
  stopStorybookGroup,
  storybookStartCommand,
  tailLog,
  waitForStorybookReady,
} from "./storybook-process.js";

/**
 * One loopback Storybook serves an outline's replay tree. It stays up while
 * a lease is held: the viewer lease is the human session, a capture lease is
 * an agent screenshot. The last release stops it.
 */

export interface OutlineLeaseHandle {
  leaseId: string;
  baseUrl: string;
}

function heapReportDir(outlineId: string): string {
  return join(outlineStorybookDir(outlineId), "heap-reports");
}

function liveStorybook(outlineId: string): OutlineStorybookState | null {
  const state = readOutlineStorybookState(outlineId);
  return state && isRecordedProcessLive(state) ? state : null;
}

async function stopStorybook(outlineId: string): Promise<void> {
  const state = readOutlineStorybookState(outlineId);
  if (!state) return;
  reportStorybookHeapLimit(heapReportDir(outlineId), state.pid);
  await stopStorybookGroup(state);
  removeOutlineStorybookState(outlineId);
}

/** Start the outline's Storybook on its prepared replay tree unless it is live. */
async function ensureStorybook(outlineId: string): Promise<OutlineStorybookState> {
  const base = outlineStorybookBase(outlineId);
  const live = liveStorybook(outlineId);
  // A Storybook started under another prefix cannot be reached at this one.
  if (live && live.base === base) return live;
  await stopStorybook(outlineId);
  await assertPluginAppManifestClean();
  ensureChildReaper();

  await prepareReplayTreeForServe(outlineId);

  const port = await pickFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const logPath = outlineStorybookLogPath(outlineId);
  mkdirSync(outlineStorybookDir(outlineId), { recursive: true });
  const startFailure = (err: unknown) =>
    new MockupCommandFailure(
      storybookStartCommand(port),
      tailLog(logPath) || (err instanceof Error ? err.message : String(err)),
    );

  let spawned: ReturnType<typeof spawnStorybook>;
  try {
    spawned = spawnStorybook({
      logPath,
      heapReportDir: heapReportDir(outlineId),
      port,
      harnessPath: join(replayTreeDir(outlineId), "harness.json"),
      base,
    });
  } catch (err) {
    throw startFailure(err);
  }
  const state: OutlineStorybookState = {
    port,
    pid: spawned.pid,
    startTime: spawned.startTime,
    baseUrl,
    base,
    startedAt: new Date().toISOString(),
  };
  writeOutlineStorybookState(outlineId, state);
  try {
    await waitForStorybookReady({
      label: `outline ${outlineId}`,
      logPath,
      baseUrl,
      child: spawned.child,
    });
  } catch (err) {
    const failure = startFailure(err);
    await stopStorybook(outlineId);
    throw failure;
  }
  return state;
}

async function acquireLease(
  outlineId: string,
  kind: OutlineLease["kind"],
): Promise<{ leaseId: string; state: OutlineStorybookState }> {
  return withOutlineMockupsLock(outlineId, async () => {
    const state = await ensureStorybook(outlineId);
    const viewer =
      kind === "viewer"
        ? liveLeases(outlineId).find((lease) => lease.kind === "viewer")
        : undefined;
    if (viewer) return { leaseId: viewer.id, state };
    const lease: OutlineLease = {
      id: `${outlineId}.${randomUUID()}`,
      kind,
      ...(kind === "capture" ? { holder: currentProcessHolder() } : {}),
      acquiredAt: new Date().toISOString(),
    };
    writeLease(outlineId, lease);
    return { leaseId: lease.id, state };
  });
}

/**
 * Hold the human session on the outline's Storybook, starting it when down.
 * One viewer lease per outline: a second acquire returns the held one. The
 * base URL is the Effort's public `/outline-mockups/<outlineId>/`.
 */
export async function acquireViewerLease(outlineId: string): Promise<OutlineLeaseHandle> {
  requireEffortDirectory(outlineId);
  const { leaseId } = await acquireLease(outlineId, "viewer");
  return { leaseId, baseUrl: outlineStorybookBase(outlineId) };
}

/**
 * Hold the outline's Storybook for an agent screenshot, starting it when
 * down. The lease ends with this process if it is never released. The base
 * URL is the loopback Storybook.
 */
export async function acquireCaptureLease(outlineId: string): Promise<OutlineLeaseHandle> {
  requireEffortDirectory(outlineId);
  const { leaseId, state } = await acquireLease(outlineId, "capture");
  return { leaseId, baseUrl: state.baseUrl };
}

/** End one lease. When no lease is left, the outline's Storybook stops. */
export async function releaseLease(leaseId: string): Promise<void> {
  const outlineId = leaseOutlineId(leaseId);
  await withOutlineMockupsLock(outlineId, async () => {
    if (!removeLease(outlineId, leaseId)) {
      throw new Error(`unknown lease ${JSON.stringify(leaseId)}`);
    }
    if (liveLeases(outlineId).length === 0) await stopStorybook(outlineId);
  });
}

/**
 * Where `/outline-mockups/<outlineId>/` goes: the live Storybook's loopback
 * URL, or null while it is down. Undefined when no Effort has that id.
 */
export function outlineStorybookTarget(
  outlineId: string,
): { baseUrl: string | null } | undefined {
  if (!isSlugSafe(outlineId) || !isEffortDirectory(outlineId)) return undefined;
  const state = liveStorybook(outlineId);
  return {
    baseUrl:
      state !== null && state.base === outlineStorybookBase(outlineId)
        ? state.baseUrl
        : null,
  };
}

/** Stop the outline's Storybook and delete its replay tree, leases, and records. */
export async function removeOutlineReplayTree(outlineId: string): Promise<void> {
  if (!existsSync(outlineMockupsRoot(outlineId))) return;
  await withOutlineMockupsLock(outlineId, async () => {
    await stopStorybook(outlineId);
    rmSync(outlineMockupsRoot(outlineId), { recursive: true, force: true });
  });
}
