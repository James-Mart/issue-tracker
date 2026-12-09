import { z } from "zod";
import { formatZodError } from "../schemas.js";
import { TRACE_SOURCES } from "../schemas/trace.js";
import { IssueError } from "./errors.js";
import type { TraceStatsFilter } from "./trace-read.js";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const isoDateTimeSchema = z.iso.datetime({ offset: true });

const statsQuerySchema = z
  .object({
    source: z.enum(TRACE_SOURCES).optional(),
    from: z.string().min(1).optional(),
    to: z.string().min(1).optional(),
    withoutTraceId: z.enum(["true", "false"]).optional(),
  })
  .strict();

function parseBoundDate(param: "from" | "to", value: string): Date {
  if (DAY_PATTERN.test(value)) {
    const iso = param === "from" ? `${value}T00:00:00.000Z` : `${value}T23:59:59.999Z`;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new IssueError("validation", `${param}: invalid date "${value}"`);
    }
    return date;
  }
  const parsed = isoDateTimeSchema.safeParse(value);
  if (!parsed.success) {
    throw new IssueError(
      "validation",
      `${param}: expected YYYY-MM-DD or ISO date-time, got "${value}"`,
    );
  }
  return new Date(parsed.data);
}

/** Validate `GET /api/traces/stats` query parameters and map them to a `TraceStatsFilter`. */
export function parseTraceStatsFilter(query: unknown): TraceStatsFilter {
  const parsed = statsQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, "invalid trace stats query"));
  }
  const { source, from, to, withoutTraceId } = parsed.data;
  const since = from !== undefined ? parseBoundDate("from", from) : undefined;
  const until = to !== undefined ? parseBoundDate("to", to) : undefined;
  if (since && until && since.getTime() > until.getTime()) {
    throw new IssueError("validation", "from must not be after to");
  }
  return {
    ...(source !== undefined && { source }),
    ...(since !== undefined && { since }),
    ...(until !== undefined && { until }),
    ...(withoutTraceId === "true" && { withoutTraceId: true }),
  };
}
