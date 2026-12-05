import { Router, type RequestHandler } from "express";
import type { DecomposerSlot } from "../decomposer-slots.js";
import { decomposerSlotSchema } from "../schemas/app-config.js";
import { formatZodError } from "../schemas/issue.js";
import { saveProposalBodySchema } from "../schemas/work-root-proposal.js";
import { IssueError } from "../services/errors.js";
import {
  saveProposal,
  viewProposal,
  viewProposals,
} from "../services/work-root-proposals.js";

const asyncRoute =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

function slotParam(raw: string): DecomposerSlot {
  const parsed = decomposerSlotSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, "invalid proposal slot"));
  }
  return parsed.data;
}

/** Shape proposals of a work root, under `/api/issues/:rootId/proposals`. */
export function createWorkRootProposalsRouter(): Router {
  const router = Router();

  router.get(
    "/:id/proposals",
    asyncRoute((req, res) => {
      res.json({ slots: viewProposals(req.params.id) });
    }),
  );

  router.get(
    "/:id/proposals/:slot",
    asyncRoute((req, res) => {
      res.json(viewProposal(req.params.id, slotParam(req.params.slot)));
    }),
  );

  router.put(
    "/:id/proposals/:slot",
    asyncRoute(async (req, res) => {
      const slot = slotParam(req.params.slot);
      const body = saveProposalBodySchema.safeParse(req.body ?? {});
      if (!body.success) {
        throw new IssueError("validation", formatZodError(body.error, "invalid proposal body"));
      }
      res.json(await saveProposal(req.params.id, slot, body.data.proposal, body.data.shapeGate));
    }),
  );

  return router;
}
