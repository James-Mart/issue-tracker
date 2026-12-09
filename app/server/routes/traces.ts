import { Router } from "express";
import { formatZodError } from "../schemas.js";
import {
  clientTraceBatchSchema,
  traceMarkerNoteSchema,
  traceMarkerPlacementSchema,
} from "../schemas/trace.js";
import { recordClientTraces } from "../services/client-traces.js";
import { IssueError } from "../services/errors.js";
import { placeTraceMarker, saveTraceMarkerNote } from "../services/trace-markers.js";
import { parseTraceListFilter, parseTraceStatsFilter } from "../services/trace-query.js";
import { listTraceMarkers, listTraces, showTrace, traceStats } from "../services/trace-read.js";

export function createTracesRouter(): Router {
  const router = Router();

  router.get("/", (req, res) => {
    res.json(listTraces(parseTraceListFilter(req.query)));
  });

  router.get("/stats", (req, res) => {
    res.json(traceStats(parseTraceStatsFilter(req.query)));
  });

  router.get("/markers", (_req, res) => {
    res.json(listTraceMarkers());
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

  router.post("/markers", (req, res) => {
    const parsed = traceMarkerPlacementSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new IssueError("validation", formatZodError(parsed.error, "invalid marker body"));
    }
    res.status(201).json({ id: placeTraceMarker(parsed.data).id });
  });

  router.patch("/markers/:id", (req, res) => {
    const parsed = traceMarkerNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new IssueError("validation", formatZodError(parsed.error, "invalid marker note body"));
    }
    saveTraceMarkerNote(req.params.id, parsed.data.note);
    res.status(204).end();
  });

  return router;
}
