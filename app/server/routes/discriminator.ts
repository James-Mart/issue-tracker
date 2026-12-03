import { Router } from "express";
import {
  readDiscriminatorView,
  type DiscriminatorView,
} from "../discriminator.js";

export function createDiscriminatorRouter(
  read: () => DiscriminatorView = readDiscriminatorView,
): Router {
  const router = Router();
  router.get("/", (_req, res, next) => {
    try {
      res.json(read());
    } catch (err) {
      next(err);
    }
  });
  return router;
}

export const discriminatorRouter = createDiscriminatorRouter();
