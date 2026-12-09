import compression from "compression";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { join } from "path";
import { distDir, hasBuiltClient, isProdEnv } from "./config.js";
import { errorHandler } from "./errors.js";
import { agentCapabilitiesRouter } from "./routes/agent-capabilities.js";
import { createBackupRouter } from "./routes/backup.js";
import { createDecomposerModelsRouter } from "./routes/decomposer-models.js";
import { discriminatorRouter } from "./routes/discriminator.js";
import { modelPinsRouter } from "./routes/model-pins.js";
import { createConversationsRouter } from "./routes/conversations.js";
import { createChannelSessionsRouter } from "./routes/channel-sessions.js";
import { createCockpitRouter } from "./routes/cockpit.js";
import { createIssuesRouter } from "./routes/issues.js";
import { createWorkRootProposalsRouter } from "./routes/work-root-proposals.js";
import { createHealthRouter } from "./routes/health.js";
import { pipelineRouter } from "./routes/pipeline.js";
import { createProjectsRouter } from "./routes/projects.js";
import {
  createRestartRouter,
  type InitiateRestart,
} from "./routes/restart.js";
import { mockupStackMiddleware } from "./routes/mockups.js";
import { createOutlineMockupsRouter } from "./routes/outline-mockups.js";
import { createReviewRuntimeRouter } from "./routes/review-runtime.js";
import { storiesRouter } from "./routes/stories.js";
import { createTracesRouter } from "./routes/traces.js";
import { transcriptionsRouter } from "./routes/transcriptions.js";
import { RESTART_SENTINEL_EXIT_CODE } from "./restart-contract.js";
import {
  agentSessions,
  type AgentSessions,
} from "./services/agent-sessions.js";
import {
  attachMultiplexedWebSocket,
  getConnectionDiagnostics,
} from "./services/multiplexed-ws.js";
import { recordRequestSpan } from "./services/request-spans.js";

export { attachMultiplexedWebSocket };

export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const start = process.hrtime.bigint();
  const path = req.originalUrl.split("?")[0];
  let logged = false;

  const writeLog = (label: string) => {
    if (logged) return;
    logged = true;
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    console.log(`[${label}] ${req.method} ${path} ${durationMs.toFixed(1)}ms`);
  };

  res.on("finish", () => {
    writeLog(String(res.statusCode));
  });

  res.on("close", () => {
    if (!res.writableFinished) {
      writeLog("closed");
    }
  });

  next();
}

function defaultInitiateRestart(sessions: AgentSessions): InitiateRestart {
  return async () => {
    await sessions.disposeAll();
    process.exit(RESTART_SENTINEL_EXIT_CODE);
  };
}

export function createApp(
  sessions: AgentSessions = agentSessions,
  initiateRestart: InitiateRestart = defaultInitiateRestart(sessions),
): Express {
  const app = express();
  app.use("/api", recordRequestSpan);
  app.use(express.json());
  app.use(compression());
  app.use(requestLogger);

  const serveStatic = isProdEnv && hasBuiltClient;
  if (serveStatic) {
    app.use(express.static(distDir));
  }

  app.use("/api/issues", createOutlineMockupsRouter());
  app.use("/api/issues", createWorkRootProposalsRouter(sessions));
  app.use("/api/issues", createIssuesRouter(sessions));
  app.use("/api/cockpit", createCockpitRouter());
  app.use("/api/channel-sessions", createChannelSessionsRouter(sessions));
  app.use("/api/stories", storiesRouter);
  app.use("/api/pipeline", pipelineRouter);
  app.use("/api/projects", createProjectsRouter(sessions));
  app.use("/api/reviews", createReviewRuntimeRouter());
  app.use("/api/conversations", createConversationsRouter(sessions));
  app.use("/api/model-pins", modelPinsRouter);
  app.use("/api/discriminator", discriminatorRouter);
  app.use("/api/agent-capabilities", agentCapabilitiesRouter);
  app.use("/api/health", createHealthRouter());
  app.use("/api/restart", createRestartRouter(sessions, initiateRestart));
  app.use("/api/backup", createBackupRouter());
  app.use("/api/decomposer-models", createDecomposerModelsRouter());
  app.use("/api/transcriptions", transcriptionsRouter);
  app.use("/api/traces", createTracesRouter());
  app.use("/mockups/:conversationId", mockupStackMiddleware);
  app.use("/outline-mockups/:effortId", mockupStackMiddleware);
  app.get("/api/diagnostics/connections", (_req, res) => {
    res.json(getConnectionDiagnostics());
  });

  if (serveStatic) {
    app.get("*", (_req, res) => {
      res.sendFile(join(distDir, "index.html"));
    });
  }

  app.use(errorHandler);
  return app;
}
