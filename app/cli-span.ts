import { randomUUID } from "node:crypto";
import { runIssueCli } from "./cli-program.js";
import { cliRuntime } from "./cli-runtime.js";
import { appGitSha } from "./server/services/app-git-sha.js";
import {
  installOperationCounters,
  runMetered,
  TraceMeter,
} from "./server/services/trace-meter.js";
import { appendTraceSummary } from "./server/services/trace-store.js";

/** A span duration as recorded: milliseconds to one decimal. */
function recordedMs(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/**
 * Run one `issue` invocation: the command, then its output, then its span
 * summary appended to the trace store beside the store it ran against.
 * Returns the exit status. Time since process start before this call is the
 * span's startup phase.
 */
export async function runTracedInvocation(argv: string[]): Promise<number> {
  const startupMs = performance.now();
  installOperationCounters();
  const meter = new TraceMeter();
  const { stdout, stderr, status, command } = await runMetered(meter, () => runIssueCli(argv));
  const outputStartedAt = performance.now();
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  const outputMs = performance.now() - outputStartedAt;
  try {
    appendTraceSummary({
      id: randomUUID(),
      source: "cli",
      name: command,
      startedAt: new Date(performance.timeOrigin).toISOString(),
      durationMs: recordedMs(performance.now()),
      state: status === 0 ? "ok" : "error",
      sha: appGitSha(),
      attrs: {
        exitCode: status,
        runtime: cliRuntime(),
        phases: {
          startupMs: recordedMs(startupMs),
          storeReadMs: recordedMs(meter.phaseMs.storeRead),
          deriveMs: recordedMs(meter.phaseMs.derive),
          outputMs: recordedMs(outputMs),
        },
        fileOps: meter.fileOps,
        launches: meter.launches,
        storeSize: meter.storeSize,
      },
    });
  } catch (err) {
    // A trace that cannot be written must not change the command's outcome.
    process.stderr.write(
      `issue: trace not recorded: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }
  return status;
}
