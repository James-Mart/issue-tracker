import { randomUUID } from "node:crypto";
import { runIssueCli } from "./cli-program.js";
import { cliRuntime } from "./cli-runtime.js";
import type { TraceDetailSpan } from "./server/schemas/trace.js";
import { appGitSha } from "./server/services/app-git-sha.js";
import {
  installOperationCounters,
  PROCESS_START_ORIGIN_MS,
  runMetered,
  TraceMeter,
} from "./server/services/trace-meter.js";
import { appendTraceDetail, appendTraceSummary } from "./server/services/trace-store.js";
import { recordedMs } from "./server/services/trace-units.js";

/** CLI invocations longer than this keep full span detail in addition to their summary. */
export const CLI_DETAIL_THRESHOLD_MS = 500;

/** One finished invocation. Times are milliseconds from the start of the invoking process. */
export interface InvocationTrace {
  command: string;
  status: number;
  runtime: string;
  startedAt: string;
  durationMs: number;
  startupMs: number;
  outputStartedAtMs: number;
  outputMs: number;
  meter: TraceMeter;
}

/** Append an invocation's span summary, and its detail when over 500 ms, to the trace store. */
export function recordInvocationTrace(trace: InvocationTrace): void {
  const { meter, status } = trace;
  const id = randomUUID();
  try {
    appendTraceSummary({
      id,
      source: "cli",
      name: trace.command,
      startedAt: trace.startedAt,
      durationMs: trace.durationMs,
      state: status === 0 ? "ok" : "error",
      sha: appGitSha(),
      attrs: {
        exitCode: status,
        runtime: trace.runtime,
        phases: {
          startupMs: recordedMs(trace.startupMs),
          storeReadMs: recordedMs(meter.phaseMs.storeRead),
          deriveMs: recordedMs(meter.phaseMs.derive),
          outputMs: recordedMs(trace.outputMs),
        },
        fileOps: meter.fileOps,
        launches: meter.launches,
        storeSize: meter.storeSize,
      },
    });
    if (trace.durationMs > CLI_DETAIL_THRESHOLD_MS) {
      const spans: TraceDetailSpan[] = [
        { name: "startup", offsetMs: 0, durationMs: recordedMs(trace.startupMs) },
        ...meter.timeline(),
        {
          name: "output",
          offsetMs: recordedMs(trace.outputStartedAtMs),
          durationMs: recordedMs(trace.outputMs),
        },
      ];
      appendTraceDetail("cli", trace.startedAt, { id, spans });
    }
  } catch (err) {
    // A trace that cannot be written must not change the command's outcome.
    process.stderr.write(
      `issue: trace not recorded: ${err instanceof Error ? err.message : String(err)}\n`,
    );
  }
}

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
  const outputStartedAtMs = performance.now();
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  recordInvocationTrace({
    command,
    status,
    runtime: cliRuntime(),
    startedAt: new Date(performance.timeOrigin).toISOString(),
    durationMs: recordedMs(performance.now()),
    startupMs,
    outputStartedAtMs,
    outputMs: performance.now() - outputStartedAtMs,
    meter,
  });
  return status;
}
