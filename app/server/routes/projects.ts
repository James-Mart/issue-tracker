import { Router, type RequestHandler } from "express";
import { mountAtPattern } from "../middleware/route-pattern.js";
import type { AgentSessions } from "../services/agent-sessions.js";
import {
  cachedProjectPrs,
  refreshProjectPrFacts,
} from "../services/pr-facts-read.js";
import { projectWorktrees } from "../services/project-worktrees.js";
import { parseArchivedIncludeFlag } from "../services/archived-list.js";
import { listProjectEfforts } from "../services/cockpit-efforts.js";
import { IssueError } from "../services/errors.js";
import { getWorkspaceFile } from "../services/project-workspace.js";
import { requireProject } from "../services/require-project.js";
import {
  deleteSecret,
  listSecretKeys,
  setSecret,
} from "../services/secret-store.js";
import { reviewCandidatesRouter } from "./review-candidates.js";
import { createReviewsRouter } from "./reviews.js";

const asyncRoute =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

function secretKeyList(projectId: string): { keys: string[] } {
  return { keys: listSecretKeys(projectId) };
}

function readSecretValue(body: unknown): string {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof (body as { value?: unknown }).value !== "string"
  ) {
    throw new IssueError("validation", "body must be { value: string }");
  }
  return (body as { value: string }).value;
}

/** Map a secret-store key rejection to 400. Other store failures stay loud. */
function callSecretStore(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("invalid secret key ")) {
      throw new IssueError("validation", err.message);
    }
    throw err;
  }
}

export function createProjectsRouter(sessions: AgentSessions): Router {
  const projectsRouter = Router();

  projectsRouter.get(
    "/:projectId/efforts",
    asyncRoute((req, res) => {
      res.json({
        efforts: listProjectEfforts(
          req.params.projectId,
          parseArchivedIncludeFlag(req.query.archived),
        ),
      });
    }),
  );

  projectsRouter.get(
    "/:projectId/worktrees",
    asyncRoute(async (req, res) => {
      const body = await projectWorktrees(req.params.projectId);
      res.json(body);
    }),
  );

  projectsRouter.get(
    "/:projectId/prs",
    asyncRoute(async (req, res) => {
      const projectId = req.params.projectId;
      const body =
        req.query.live === "1"
          ? await refreshProjectPrFacts(projectId)
          : cachedProjectPrs(projectId);
      res.json(body);
    }),
  );

  projectsRouter.get(
    "/:projectId/secrets",
    asyncRoute((req, res) => {
      const projectId = requireProject(req.params.projectId);
      res.json(secretKeyList(projectId));
    }),
  );

  projectsRouter.put(
    "/:projectId/secrets/:key",
    asyncRoute((req, res) => {
      const projectId = requireProject(req.params.projectId);
      const value = readSecretValue(req.body);
      callSecretStore(() => setSecret(projectId, req.params.key, value));
      res.json(secretKeyList(projectId));
    }),
  );

  projectsRouter.delete(
    "/:projectId/secrets/:key",
    asyncRoute((req, res) => {
      const projectId = requireProject(req.params.projectId);
      callSecretStore(() => deleteSecret(projectId, req.params.key));
      res.json(secretKeyList(projectId));
    }),
  );

  mountAtPattern(
    projectsRouter,
    "/:projectId/review-candidates",
    reviewCandidatesRouter,
  );
  mountAtPattern(
    projectsRouter,
    "/:projectId/reviews",
    createReviewsRouter(sessions),
  );

  projectsRouter.get(
    "/:projectId/workspace/:relativePath(*)",
    asyncRoute((req, res) => {
      const { bytes, mime: contentType } = getWorkspaceFile(
        req.params.projectId,
        req.params.relativePath,
      );
      res.type(contentType);
      res.send(bytes);
    }),
  );

  return projectsRouter;
}
