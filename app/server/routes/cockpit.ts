import { Router } from "express";
import { listCockpitEfforts } from "../services/cockpit-efforts.js";

export function createCockpitRouter(): Router {
  const router = Router();

  router.get("/efforts", (_req, res, next) => {
    try {
      res.json({ efforts: listCockpitEfforts() });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
