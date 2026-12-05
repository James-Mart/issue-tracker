import { Router } from "express";
import {
  decomposerModelPutBodySchema,
  decomposerSlotSchema,
  formatZodError,
} from "../schemas.js";
import {
  decomposerModels,
  setDecomposerModel,
} from "../services/decomposer-models.js";
import { IssueError } from "../services/errors.js";

export function createDecomposerModelsRouter(): Router {
  const router = Router();

  router.get("/", (_req, res) => {
    res.json(decomposerModels());
  });

  router.put("/:slot", (req, res) => {
    const slot = decomposerSlotSchema.safeParse(req.params.slot);
    if (!slot.success) {
      throw new IssueError(
        "validation",
        formatZodError(slot.error, "invalid decomposer slot"),
      );
    }
    const body = decomposerModelPutBodySchema.safeParse(req.body);
    if (!body.success) {
      throw new IssueError(
        "validation",
        formatZodError(body.error, "invalid decomposer model"),
      );
    }
    res.json(setDecomposerModel(slot.data, body.data.modelId));
  });

  return router;
}
