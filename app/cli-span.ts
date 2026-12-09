import { randomUUID } from "node:crypto";
import { runIssueCli } from "./cli-program.js";
import { cliRuntime } from "./cli-runtime.js";
import type { TraceDetailSpan } from "./server/schemas/trace.js";
import { appGitSha } from "./server/services/app-git-sha.js";
import {
  installOperationCounters,
  PROCESS_START_ORIGIN_MS,
  recordedMs,
  runMetered,
  TraceMeter,
} from "./server/services/trace-meter.js";
import { appendTraceDetail, appendTraceSummary } from "./server/services/trace-store.js";

/** CLI invocations longer than this keep full span detail in addition to their summary. */
export const CLI_DETAIL_THRESHOLD_MS = 500;

/**
 * Run one `issue` invocation: the command, then its output, then its span
 * summary (and detail when over 500 ms) appended to the trace store beside the
 * store it ran against. Returns the exit status. Time since process start
 * before this call is the span's startup phase.
 */
export async function runTracedInvocation(argv: string[]): Promise<number> {
  const startupMs = performance.now();
  installOperationCounters();
  const meter = new TraceMeter(PROCESS_START_ORIGIN_MS);
  const { stdout, stderr, status, command } = await runMetered(meter, () => runIssueCli(argv));
  const outputStartedAt = performance.now();
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  const outputMs = performance.now() - outputStartedAt;
  const id = randomUUID();
  const startedAt = new Date(performance.timeOrigin).toISOString();
  const durationMs = recordedMs(performance.now());
  try {
    appendTraceSummary({
      id,
      source: "cli",
      name: command,
      startedAt,
      durationMs,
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
    if (durationMs > CLI_DETAIL_THRESHOLD_MS) {
      // Spans are pushed on completion, so a nested span finishes before its enclosing phase.
      const spans: TraceDetailSpan[] = [
        { name: "startup", offsetMs: 0, durationMs: recordedMs(startupMs) },
        ...[...meter.spans].sort((a, b) => a.offsetMs - b.offsetMs),
        { name: "output", offsetMs: recordedMs(outputStartedAt), durationMs: recordedMs(outputMs) },
      ];
      appendTraceDetail("cli", startedAt, { id, spans });
    }
  } catch (err) {
    // A trace that cannot be written must not change the command's outcome.
    process.stderr.write(
      `issue: trace not recorded: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }
  return status;
}
