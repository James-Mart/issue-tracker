import { Router, type RequestHandler } from "express";
import {
  createModelPinBodySchema,
  deleteModelPinBodySchema,
  editModelPinBodySchema,
  formatZodError,
} from "../schemas.js";
import { CursorAgentError } from "../services/agent-sdk.js";
import { IssueError } from "../services/errors.js";
import {
  createSettingsPin,
  deleteSettingsPin,
  editPin,
  readPinReferences,
  resetBuiltInOverride,
} from "../services/model-pin-writes.js";
import {
  listPinsView,
  readPinEditorCatalog,
  refreshPinEditorCatalog,
  type PinServiceOptions,
} from "../services/model-pins.js";

/**
 * Async handler for every model-pins route. Each reads the catalog, so a
 * catalog the SDK cannot list with no usable copy on disk answers `502`.
 */
const modelPinsRoute =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch((err: unknown) => {
      if (err instanceof CursorAgentError) {
        res.status(502).json({ error: err.message });
        return;
      }
      next(err);
    });

export type ModelPinsRouterOptions = PinServiceOptions;

export function createModelPinsRouter(
  options: ModelPinsRouterOptions = {},
): Router {
  const router = Router();

  router.get(
    "/",
    modelPinsRoute(async (_req, res) => {
      res.json(await listPinsView(options));
    }),
  );

  router.post(
    "/",
    modelPinsRoute(async (req, res) => {
      const parsed = createModelPinBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new IssueError(
          "validation",
          formatZodError(parsed.error, "invalid model pin"),
        );
      }
      res.status(201).json(await createSettingsPin(parsed.data, options));
    }),
  );

  router.get(
    "/catalog",
    modelPinsRoute(async (_req, res) => {
      res.json(await readPinEditorCatalog(options));
    }),
  );

  router.post(
    "/catalog/refresh",
    modelPinsRoute(async (_req, res) => {
      res.json(await refreshPinEditorCatalog(options));
    }),
  );

  router.patch(
    "/:id",
    modelPinsRoute(async (req, res) => {
      const parsed = editModelPinBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new IssueError(
          "validation",
          formatZodError(parsed.error, "invalid model pin edit"),
        );
      }
      res.json(await editPin(req.params.id, parsed.data, options));
    }),
  );

  router.get("/:id/references", (req, res) => {
    res.json(readPinReferences(req.params.id, options));
  });

  router.delete(
    "/:id",
    modelPinsRoute(async (req, res) => {
      const parsed = deleteModelPinBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new IssueError(
          "validation",
          formatZodError(parsed.error, "invalid model pin delete"),
        );
      }
      res.json(await deleteSettingsPin(req.params.id, parsed.data, options));
    }),
  );

  router.delete(
    "/:id/override",
    modelPinsRoute(async (req, res) => {
      res.json(await resetBuiltInOverride(req.params.id, options));
    }),
  );

  return router;
}

export const modelPinsRouter = createModelPinsRouter();
