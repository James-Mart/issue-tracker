import { Router } from "express";
import {
  readDiscriminatorView,
  resetDiscriminatorMatrix,
  writeDiscriminatorCell,
  type DiscriminatorCellWrite,
  type DiscriminatorMatrixReset,
  type DiscriminatorView,
} from "../discriminator.js";
import { discriminatorCellBodySchema, formatZodError } from "../schemas.js";
import { IssueError } from "../services/errors.js";

export function createDiscriminatorRouter(
  read: () => DiscriminatorView = readDiscriminatorView,
  writeCell: (input: DiscriminatorCellWrite) => DiscriminatorView = writeDiscriminatorCell,
  resetMatrix: (input: DiscriminatorMatrixReset) => DiscriminatorView =
    resetDiscriminatorMatrix,
): Router {
  const router = Router();
  router.get("/", (_req, res, next) => {
    try {
      res.json(read());
    } catch (err) {
      next(err);
    }
  });
  router.post("/:matrix/reset", (req, res, next) => {
    try {
      res.json(resetMatrix({ matrix: req.params.matrix }));
    } catch (err) {
      next(err);
    }
  });
  router.put("/:matrix/:row/:column", (req, res, next) => {
    try {
      const parsed = discriminatorCellBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new IssueError(
          "validation",
          formatZodError(parsed.error, "invalid discriminator cell"),
        );
      }
      res.json(
        writeCell({
          matrix: req.params.matrix,
          row: req.params.row,
          column: req.params.column,
          value: parsed.data.value,
        }),
      );
    } catch (err) {
      next(err);
    }
  });
  return router;
}

export const discriminatorRouter = createDiscriminatorRouter();
