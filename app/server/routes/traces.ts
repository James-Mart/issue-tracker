import { Router } from "express";
import { formatZodError } from "../schemas.js";
import { clientTraceBatchSchema } from "../schemas/trace.js";
import { recordClientTraces } from "../services/client-traces.js";
import { IssueError } from "../services/errors.js";

export function createTracesRouter(): Router {
  const router = Router();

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
