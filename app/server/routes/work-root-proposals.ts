import { Router, type RequestHandler } from "express";
import type { DecomposerSlot } from "../decomposer-slots.js";
import { decomposerSlotSchema } from "../schemas/app-config.js";
import { formatZodError } from "../schemas/issue.js";
import {
  approveProposalBodySchema,
  saveProposalBodySchema,
} from "../schemas/work-root-proposal.js";
import { assertEmptyRequestBody } from "../services/empty-request-body.js";
import { IssueError } from "../services/errors.js";
import {
  approveProposal,
  discardProposals,
  type ShapeGateSessions,
} from "../services/shape-gate.js";
import {
  saveProposal,
  viewProposal,
  viewProposalStacks,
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
export function createWorkRootProposalsRouter(sessions: ShapeGateSessions): Router {
  const router = Router();

  router.get(
    "/:id/proposals",
    asyncRoute((req, res) => {
      res.json({ slots: viewProposalStacks(req.params.id) });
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

  router.post(
    "/:id/proposals/approve",
    asyncRoute(async (req, res) => {
      const body = approveProposalBodySchema.safeParse(req.body ?? {});
      if (!body.success) {
        throw new IssueError("validation", formatZodError(body.error, "invalid approve body"));
      }
      res.json({ id: await approveProposal(req.params.id, body.data.slot, sessions) });
    }),
  );

  router.post(
    "/:id/proposals/discard",
    asyncRoute(async (req, res) => {
      assertEmptyRequestBody(req.body, "invalid discard body");
      res.json(await discardProposals(req.params.id, sessions));
    }),
  );

  return router;
}
