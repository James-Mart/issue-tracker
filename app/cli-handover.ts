import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import type { MessagePort } from "node:worker_threads";
import { runIssueCli } from "./cli-program.js";
import { recordInvocationTrace } from "./cli-span.js";
import { issuesDir, issuesDirFor } from "./server/config.js";
import { relayGitThrough } from "./server/services/git-relay.js";
import { startIssueEventsWatcher } from "./server/services/issue-events.js";
import { readStoreWithoutLock } from "./server/services/issues-store-lock.js";
import {
  installOperationCounters,
  runMetered,
  TraceMeter,
} from "./server/services/trace-meter.js";
import { recordedMs } from "./server/services/trace-units.js";

/** A read-only `issue` invocation another process hands to this one. */
export interface HandoverRequest {
  argv: string[];
  env: Record<string, string>;
  /** When the invoking process started, in epoch milliseconds. */
  startedAtMs: number;
  startupMs: number;
}

export type HandoverReply =
  | { stdout: string; stderr: string; status: number }
  | { declined: string };

const LAUNCHERS = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const;

let declinedReason: string | undefined;

// Recorded even when the caller catches the throw and carries on.
function runLocally(reason: string): never {
  declinedReason ??= reason;
  throw new Error(`issue: ${reason}; this command runs in its own process`);
}

/**
 * Prepare this thread to run handed-over invocations: it never writes the
 * store or launches a subprocess other than read-only git, which runs on the
 * thread at the other end of `gitPort` (an invocation that tries is declined,
 * for the invoking process to run itself), and it watches the store so reads
 * reuse the warm snapshot.
 */
export function startHandoverService(gitPort: MessagePort): void {
  installOperationCounters();
  for (const launcher of LAUNCHERS) {
    Reflect.set(childProcess, launcher, () => runLocally("launches a subprocess"));
  }
  syncBuiltinESMExports();
  relayGitThrough(gitPort);
  readStoreWithoutLock(() => runLocally("writes the store"));
  startIssueEventsWatcher();
}

// Run against exactly the invoking process's environment, not this thread's.
function envOverlay(env: Record<string, string>): Record<string, string | undefined> {
  const overlay: Record<string, string | undefined> = { ...env };
  for (const key of Object.keys(process.env)) {
    if (!(key in env)) overlay[key] = undefined;
  }
  return overlay;
}

/**
 * Run one handed-over invocation and record its trace as the invoking
 * process would have. Invocations run one at a time.
 */
export async function runHandedOverInvocation(request: HandoverRequest): Promise<HandoverReply> {
  if (resolve(issuesDirFor(request.env)) !== resolve(issuesDir)) {
    return { declined: "opens a different store" };
  }
  if (request.env.ISSUE_TRACKER_GUEST === "1") return { declined: "runs as a guest" };
  declinedReason = undefined;
  const originMs = performance.now() - (Date.now() - request.startedAtMs);
  const meter = new TraceMeter(originMs);
  const result = await runMetered(meter, () =>
    runIssueCli(request.argv, { env: envOverlay(request.env) }),
  );
  if (declinedReason !== undefined) return { declined: declinedReason };
  const elapsedMs = performance.now() - originMs;
  recordInvocationTrace({
    command: result.command,
    status: result.status,
    runtime: "handover",
    startedAt: new Date(request.startedAtMs).toISOString(),
    durationMs: recordedMs(elapsedMs),
    startupMs: request.startupMs,
    outputStartedAtMs: elapsedMs,
    outputMs: 0,
    meter,
  });
  return { stdout: result.stdout, stderr: result.stderr, status: result.status };
}
