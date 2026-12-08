import { Router, type RequestHandler } from "express";
import { CursorAgentError } from "../services/agent-sdk.js";
import {
  listPinsView,
  type CatalogRefreshOptions,
} from "../services/model-pins.js";

const asyncRoute =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

export type ModelPinsRouterOptions = CatalogRefreshOptions;

export function createModelPinsRouter(
  options: ModelPinsRouterOptions = {},
): Router {
  const router = Router();

  router.get(
    "/",
    asyncRoute(async (_req, res) => {
      try {
        const view = await listPinsView(options);
        res.json(view);
      } catch (err) {
        if (err instanceof CursorAgentError) {
          res.status(502).json({ error: err.message });
          return;
        }
        throw err;
      }
    }),
  );

  return router;
}

export const modelPinsRouter = createModelPinsRouter();
