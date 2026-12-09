import { Option, type Command } from "commander";
import { coercePositiveInt } from "./cli-coerce.js";
import { TRACE_SOURCES, type TraceSource } from "./server/schemas/trace.js";
import {
  DEFAULT_TRACE_LIST_LIMIT,
  listTraces,
  showTrace,
  traceStats,
} from "./server/services/trace-read.js";
import { DAY_MS } from "./server/services/trace-store.js";

type Run = (action: () => unknown) => Promise<void>;

const AGO_UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: DAY_MS,
};

/** An ISO date or date-time, or a span ago such as `30m`, `2h`, or `7d`. */
function parseTraceTime(flag: string, value: string, now: number): Date {
  const ago = /^(\d+)([smhd])$/.exec(value);
  if (ago) return new Date(now - Number(ago[1]) * AGO_UNIT_MS[ago[2]]);
  const ms = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}/.test(value) || Number.isNaN(ms)) {
    throw new Error(`${flag} "${value}" is not an ISO date-time or a span ago like 30m, 2h, 7d`);
  }
  return new Date(ms);
}

function parseTimeBounds(
  opts: { since?: string; until?: string },
  now: number,
): { since?: Date; until?: Date } {
  return {
    since: opts.since === undefined ? undefined : parseTraceTime("--since", opts.since, now),
    until: opts.until === undefined ? undefined : parseTraceTime("--until", opts.until, now),
  };
}

export function registerTraceCommands(program: Command, run: Run): void {
  const trace = program
    .command("trace")
    .description("read timing traces of the store this process serves");

  trace
    .command("list")
    .description("print trace summaries as JSON, newest first")
    .addOption(new Option("--source <source>", "only traces from this source").choices(TRACE_SOURCES))
    .option("--name <name>", 'only traces with exactly this name, e.g. "issue story view"')
    .option("--since <time>", "only traces started at or after this ISO time or span ago (30m, 2h, 7d)")
    .option("--until <time>", "only traces started at or before this ISO time or span ago")
    .option("--marked", "only traces a slow marker names or whose 15 s window before the marker covers them")
    .option("--limit <n>", "at most n traces", String(DEFAULT_TRACE_LIST_LIMIT))
    .addHelpText(
      "after",
      `
Output shape:
  traces          array of summaries, newest startedAt first:
                    { id, source, name, startedAt, durationMs, state, sha, traceId?, stream?, attrs }
                  source is client | server | cli; state is ok | error for server and cli,
                  settled | unsettled | superseded for client; sha is the app git sha (null
                  when the app is not a git checkout)
  malformedLines  lines skipped as malformed in the trace segments read

CLI attrs:
  exitCode, runtime (bundle | source), fileOps, launches,
  storeSize (issue records read; null when the command read no store),
  phases { startupMs, storeReadMs, deriveMs, outputMs }

Server attrs (name is the method and route pattern; stream is true for the
/api/ws connection and event-stream responses):
  status (null when the connection closed before a response started),
  path, launches, launchBlockMs (main-thread ms per launch), fileOps,
  eventLoopDelayMs, rssBytes, heapUsedBytes,
  storeSize (issue records read; null when the request read no store),
  brokerRestarts? [{ at, exitCode, signal }]

Client attrs (id is the interaction's trace id, which its requests carry as
x-trace-id; durationMs runs from the input to settled, or to the moment the
interaction ended unsettled or superseded):
  route (the route pattern), path, input (click | key | submit | navigation),
  label? (the control's label as rendered),
  nextPaintMs (null when the interaction ended before a paint),
  requests (how many the interaction waited for),
  overheadMs (the time tracing itself took)
`,
    )
    .action(
      (opts: {
        source?: TraceSource;
        name?: string;
        since?: string;
        until?: string;
        marked?: boolean;
        limit: string;
      }) =>
        run(() => {
          const now = Date.now();
          const traces = listTraces({
            source: opts.source,
            name: opts.name,
            ...parseTimeBounds(opts, now),
            marked: opts.marked === true,
            limit: coercePositiveInt(opts.limit, "--limit"),
          });
          console.log(JSON.stringify(traces, null, 2));
        }),
    );

  trace
    .command("show")
    .argument("<traceId>", "span id or client interaction trace id")
    .description("print one trace with its detail and covering slow markers as JSON")
    .addHelpText(
      "after",
      `
Output shape:
  trace           { summary, detail } for the requested trace:
                    summary: { id, source, name, startedAt, durationMs, state, sha, traceId?, stream?, attrs }
                    detail:  { id, spans: [{ name, offsetMs, durationMs, attrs? }] } or null
  serverSpans     array of { summary, detail } for server spans sharing a client
                  interaction's traceId, earliest startedAt first ([] for server
                  and cli traces)
  markers         slow markers covering the trace or its serverSpans, earliest
                  at first: { id, at, traceId?, note? }
  malformedLines  lines skipped as malformed in the trace segments read
`,
    )
    .action((traceId: string) =>
      run(() => {
        const result = showTrace(traceId);
        if (!result) {
          throw new Error(`unknown trace "${traceId}"`);
        }
        console.log(JSON.stringify(result, null, 2));
      }),
    );

  trace
    .command("stats")
    .description("print per-name count, p50, and p95 latency stats as JSON")
    .addOption(new Option("--source <source>", "only traces from this source").choices(TRACE_SOURCES))
    .option("--since <time>", "only traces started at or after this ISO time or span ago (30m, 2h, 7d)")
    .option("--until <time>", "only traces started at or before this ISO time or span ago")
    .option("--sha <sha>", "only traces whose app git sha equals or starts with this sha")
    .addHelpText(
      "after",
      `
Output shape:
  names           per-(source, name) latency stats, slowest p95 first (stream-flagged
                  traces excluded):
                    { name, source, count, p50, p95, trend: [{ day, p50, p95 }] }
                  p50 and p95 are nearest-rank percentiles in milliseconds; trend
                  holds per-UTC-day percentiles sorted ascending by day
  folded          per-route interaction names folded into "other" (from summaries carrying
                  attrs.route and attrs.foldedName), sorted by route:
                    { route, names }
  malformedLines  lines skipped as malformed in the trace segments read
`,
    )
    .action(
      (opts: {
        source?: TraceSource;
        since?: string;
        until?: string;
        sha?: string;
      }) =>
        run(() => {
          const now = Date.now();
          const stats = traceStats({
            source: opts.source,
            ...parseTimeBounds(opts, now),
            sha: opts.sha,
          });
          console.log(JSON.stringify(stats, null, 2));
        }),
    );
}
