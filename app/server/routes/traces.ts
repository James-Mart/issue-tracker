import { Router } from "express";
import { formatZodError } from "../schemas.js";
import { clientTraceBatchSchema } from "../schemas/trace.js";
import { recordClientTraces } from "../services/client-traces.js";
import { IssueError } from "../services/errors.js";
import { parseTraceListFilter, parseTraceStatsFilter } from "../services/trace-query.js";
import { listTraces, showTrace, traceStats } from "../services/trace-read.js";

export function createTracesRouter(): Router {
  const router = Router();

  router.get("/", (req, res) => {
    res.json(listTraces(parseTraceListFilter(req.query)));
  });

  router.get("/stats", (req, res) => {
    res.json(traceStats(parseTraceStatsFilter(req.query)));
  });

  router.get("/:traceId", (req, res) => {
    const shown = showTrace(req.params.traceId);
    if (!shown) {
      throw new IssueError("not_found", `unknown trace "${req.params.traceId}"`);
    }
    res.json(shown);
  });

  router.post("/", (req, res) => {
    const parsed = clientTraceBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new IssueError("validation", formatZodError(parsed.error, "invalid traces body"));
    }
    recordClientTraces(parsed.data);
    res.status(204).end();
  });

  return router;
}
