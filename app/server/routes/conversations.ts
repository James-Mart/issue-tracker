import { Router, type RequestHandler, type Response } from "express";
import { basename } from "path";
import { uploadConversationAttachment } from "../middleware/upload-conversation-attachment.js";
import {
  agentSessions,
  type ActiveRun,
  type AgentSessions,
} from "../services/agent-sessions.js";
import {
  getConversationAttachment,
  listConversationAttachments,
  missingConversationAttachments,
  putConversationAttachment,
  removeConversationAttachment,
} from "../services/conversation-attachments.js";
import {
  postConversationMessage,
  type ConversationMessageDelivery,
} from "../services/conversation-message.js";
import { IssueError } from "../services/errors.js";
import {
  assertGuestAllowsAgentLaunch,
  GUEST_REFUSED_CONVERSATION_PROMPT,
} from "../services/guest-agent-launch.js";
import { forkConversation } from "../services/conversation-fork.js";
import {
  archiveConversation,
  createConversation,
  deleteConversation,
  listConversations,
  readConversation,
  readConversationMeta,
  readConversationTranscriptPage,
  setPendingMessage,
  startConversationPrompt,
  updateMeta,
} from "../services/conversations.js";
import { COMPOSER_25_PIN_ID } from "../services/model-pins.js";
import { requireProjectWorkspace } from "../services/project-workspace.js";
import { DEFAULT_TRANSCRIPT_PAGE_LIMIT } from "../services/transcript-page.js";
import {
  assertConversationActiveRun,
  assertConversationAttachmentMeta,
  assertConversationAttachmentsList,
  assertConversationListItem,
  assertConversationTranscriptPage,
  type ConversationActiveRun,
  type ConversationMetaDetail,
  type ConversationMetaPatch,
} from "../schemas.js";

const DEFAULT_TITLE = "New conversation";
const DEFAULT_MODEL = COMPOSER_25_PIN_ID;

function parseForkSeqBody(raw: unknown): number | { error: string } {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
    return { error: "seq must be a non-negative integer" };
  }
  return raw;
}

function parseIntQuery(
  raw: unknown,
  name: string,
  min: number,
): number | { error: string } {
  const text = Array.isArray(raw) ? raw[0] : raw;
  const bound = min === 0 ? "non-negative" : "positive";
  if (typeof text !== "string" && typeof text !== "number") {
    return { error: `${name} must be a ${bound} integer` };
  }
  const value = typeof text === "number" ? text : Number(text);
  if (!Number.isInteger(value) || value < min) {
    return { error: `${name} must be a ${bound} integer` };
  }
  return value;
}

type TranscriptHistoryQuery =
  | { ok: true; mode: "since"; sinceSeq: number }
  | { ok: true; mode: "page"; before?: number; limit: number }
  | { ok: false; error: string };

function parseTranscriptHistoryQuery(query: {
  sinceSeq?: unknown;
  before?: unknown;
  limit?: unknown;
}): TranscriptHistoryQuery {
  if (query.sinceSeq !== undefined && query.before !== undefined) {
    return { ok: false, error: "sinceSeq cannot be combined with before" };
  }
  if (query.sinceSeq !== undefined && query.limit !== undefined) {
    return { ok: false, error: "sinceSeq cannot be combined with limit" };
  }
  if (query.sinceSeq !== undefined) {
    const sinceSeq = parseIntQuery(query.sinceSeq, "sinceSeq", 0);
    if (typeof sinceSeq === "object") return { ok: false, error: sinceSeq.error };
    return { ok: true, mode: "since", sinceSeq };
  }
  const before =
    query.before === undefined
      ? undefined
      : parseIntQuery(query.before, "before", 1);
  if (typeof before === "object") return { ok: false, error: before.error };
  const limit =
    query.limit === undefined
      ? DEFAULT_TRANSCRIPT_PAGE_LIMIT
      : parseIntQuery(query.limit, "limit", 1);
  if (typeof limit === "object") return { ok: false, error: limit.error };
  return {
    ok: true,
    mode: "page",
    limit,
    ...(before !== undefined ? { before } : {}),
  };
}

const asyncRoute =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

function activeRunState(
  sessions: AgentSessions,
  conversationId: string,
): ConversationActiveRun {
  const run = sessions.getActiveRun(conversationId);
  if (!run) {
    return { active: false, runId: null, startedAt: null };
  }
  return { active: true, runId: run.id, startedAt: run.startedAt };
}

async function cancelUntilSettled(
  sessions: AgentSessions,
  conversationId: string,
  run: ActiveRun,
): Promise<void> {
  await sessions.cancel(conversationId);
  await run.wait();
}

function parseAttachmentNames(
  raw: unknown,
): { ok: true; names: string[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, names: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: "attachments must be an array" };
  }
  const names: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !item.trim()) {
      return {
        ok: false,
        error: "attachments must be an array of non-empty strings",
      };
    }
    names.push(item.trim());
  }
  return { ok: true, names };
}

type ParsedPromptBody =
  | { ok: true; prompt: string; attachments: string[] }
  | { ok: false; error: string };

function parsePromptBody(body: {
  prompt?: unknown;
  attachments?: unknown;
}): ParsedPromptBody {
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const attachmentsResult = parseAttachmentNames(body.attachments);
  if (!attachmentsResult.ok) {
    return { ok: false, error: attachmentsResult.error };
  }
  const attachments = attachmentsResult.names;
  if (!prompt && attachments.length === 0) {
    return { ok: false, error: "prompt is required" };
  }
  return { ok: true, prompt, attachments };
}

function attachmentValidationError(
  conversationId: string,
  attachments: string[],
): string | null {
  if (attachments.length === 0) return null;
  const missing = missingConversationAttachments(conversationId, attachments);
  if (missing.length === 0) return null;
  return `attachment not found: ${missing.join(", ")}`;
}

function respondWithConversationMessage(
  res: Response,
  delivery: ConversationMessageDelivery,
): void {
  if (delivery.status === "failed") {
    res.status(502).json({ error: delivery.message });
    return;
  }
  if (delivery.status === "started") {
    res.status(202).json({ runId: delivery.runId });
    return;
  }
  if (delivery.status === "steered") {
    res.status(202).json({ steered: true });
    return;
  }
  res.status(202).json({ pending: true });
}

export function createConversationsRouter(
  sessions: AgentSessions = agentSessions,
): Router {
  const router = Router();

  router.get("/", (req, res) => {
    const showArchived = req.query.showArchived === "true";
    res.json(
      listConversations()
        .filter((meta) => !meta.issueId)
        .filter((meta) => showArchived || !meta.archived)
        .map((meta) =>
          assertConversationListItem({
            ...meta,
            activeRun: activeRunState(sessions, meta.id).active,
          }),
        ),
    );
  });

  router.get(
    "/:id",
    asyncRoute(async (req, res) => {
      const detail: ConversationMetaDetail = {
        meta: readConversationMeta(req.params.id),
      };
      res.json(detail);
    }),
  );

  router.post(
    "/",
    asyncRoute(async (req, res) => {
      const body = req.body as {
        projectId?: unknown;
        title?: unknown;
        model?: unknown;
        message?: unknown;
      };
      const projectId =
        typeof body.projectId === "string" ? body.projectId.trim() : "";
      if (!projectId) {
        res.status(400).json({ error: "projectId is required" });
        return;
      }

      requireProjectWorkspace(projectId);

      const title =
        typeof body.title === "string" && body.title.trim()
          ? body.title.trim()
          : DEFAULT_TITLE;
      const model =
        typeof body.model === "string" && body.model.trim()
          ? body.model.trim()
          : DEFAULT_MODEL;
      const message =
        typeof body.message === "string" ? body.message.trim() : "";

      const meta = await createConversation({
        projectId,
        title,
        model,
        ...(message ? { message } : {}),
      });

      // Run start is outside serialize: sendPrompt → updateMeta(agentId) would
      // deadlock if nested inside the conversations write chain.
      if (message) {
        const started = await startConversationPrompt(
          meta.id,
          message,
          sessions,
          { persistPrompt: false },
        );
        if (!started.ok) {
          res.status(502).json({ error: started.message });
          return;
        }
      }

      res.status(201).json(meta);
    }),
  );

  router.patch(
    "/:id",
    asyncRoute(async (req, res) => {
      const body = req.body as {
        title?: unknown;
        model?: unknown;
        archived?: unknown;
      };
      const patch: ConversationMetaPatch = {};
      let archive = false;
      if (body.title !== undefined) {
        if (typeof body.title !== "string") {
          res.status(400).json({ error: "title must be a string" });
          return;
        }
        patch.title = body.title;
      }
      if (body.model !== undefined) {
        if (typeof body.model !== "string") {
          res.status(400).json({ error: "model must be a string" });
          return;
        }
        patch.model = body.model;
      }
      if (body.archived !== undefined) {
        if (typeof body.archived !== "boolean") {
          res.status(400).json({ error: "archived must be a boolean" });
          return;
        }
        if (body.archived) archive = true;
        else patch.archived = false;
      }
      if (
        patch.title === undefined &&
        patch.model === undefined &&
        body.archived === undefined
      ) {
        res.status(400).json({ error: "title, model, or archived is required" });
        return;
      }

      const meta = archive
        ? await archiveConversation(req.params.id, sessions, patch)
        : await updateMeta(req.params.id, patch);
      res.json(meta);
    }),
  );

  router.delete(
    "/:id",
    asyncRoute(async (req, res) => {
      await sessions.dispose(req.params.id);
      await deleteConversation(req.params.id);
      res.status(204).end();
    }),
  );

  router.get(
    "/:id/run",
    asyncRoute(async (req, res) => {
      readConversationMeta(req.params.id);
      res.json(
        assertConversationActiveRun(activeRunState(sessions, req.params.id)),
      );
    }),
  );

  router.get(
    "/:id/transcript",
    asyncRoute(async (req, res) => {
      const parsed = parseTranscriptHistoryQuery(req.query);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      if (parsed.mode === "since") {
        const { transcript } = readConversation(req.params.id);
        const latestSeq = transcript.at(-1)?.seq ?? 0;
        const events = transcript.filter(
          (event) => (event.seq ?? 0) > parsed.sinceSeq,
        );
        res.json(assertConversationTranscriptPage({ events, latestSeq }));
        return;
      }
      res.json(
        assertConversationTranscriptPage(
          readConversationTranscriptPage(req.params.id, {
            limit: parsed.limit,
            ...(parsed.before !== undefined ? { before: parsed.before } : {}),
          }),
        ),
      );
    }),
  );

  router.post(
    "/:id/cancel",
    asyncRoute(async (req, res) => {
      const activeRun = sessions.getActiveRun(req.params.id);
      if (!activeRun) {
        res.status(409).json({ error: "No active run to cancel" });
        return;
      }
      // Responding after the run settles lets a follow-up archive succeed.
      await cancelUntilSettled(sessions, req.params.id, activeRun);
      res.sendStatus(200);
    }),
  );

  router.patch(
    "/:id/pending",
    asyncRoute(async (req, res) => {
      const body = req.body as { text?: unknown; attachments?: unknown };
      const text = typeof body.text === "string" ? body.text.trim() : "";
      const attachmentsResult = parseAttachmentNames(body.attachments);
      if (!attachmentsResult.ok) {
        res.status(400).json({ error: attachmentsResult.error });
        return;
      }
      const attachments = attachmentsResult.names;
      if (!text && attachments.length === 0) {
        res.status(400).json({ error: "text or attachments is required" });
        return;
      }

      const attachmentError = attachmentValidationError(req.params.id, attachments);
      if (attachmentError) {
        res.status(400).json({ error: attachmentError });
        return;
      }

      const meta = await setPendingMessage(req.params.id, text, attachments);
      res.json(meta);
    }),
  );

  router.delete(
    "/:id/pending",
    asyncRoute(async (req, res) => {
      await setPendingMessage(req.params.id, null);
      res.status(204).end();
    }),
  );

  router.get(
    "/:id/attachments",
    asyncRoute(async (req, res) => {
      const attachments = await listConversationAttachments(req.params.id);
      res.json(
        assertConversationAttachmentsList({
          attachments: attachments.map((meta) =>
            assertConversationAttachmentMeta(meta),
          ),
        }),
      );
    }),
  );

  router.post(
    "/:id/attachments",
    uploadConversationAttachment,
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file) {
        throw new IssueError("validation", "attachment is required");
      }
      const name = basename(file.originalname);
      const meta = await putConversationAttachment(
        req.params.id,
        name,
        file.buffer,
      );
      res.status(201).json(assertConversationAttachmentMeta(meta));
    }),
  );

  router.get(
    "/:id/attachments/:name",
    asyncRoute(async (req, res) => {
      const { bytes, mimeType } = await getConversationAttachment(
        req.params.id,
        req.params.name,
      );
      res.type(mimeType);
      res.send(bytes);
    }),
  );

  router.delete(
    "/:id/attachments/:name",
    asyncRoute(async (req, res) => {
      await removeConversationAttachment(req.params.id, req.params.name);
      res.status(204).end();
    }),
  );

  router.post(
    "/:id/messages",
    asyncRoute(async (req, res) => {
      const parsed = parsePromptBody(req.body as Record<string, unknown>);
      if (!parsed.ok) {
        res.status(400).json({ error: parsed.error });
        return;
      }
      const { prompt, attachments } = parsed;

      const conversationId = req.params.id;
      const attachmentError = attachmentValidationError(
        conversationId,
        attachments,
      );
      if (attachmentError) {
        res.status(400).json({ error: attachmentError });
        return;
      }

      respondWithConversationMessage(
        res,
        await postConversationMessage(conversationId, prompt, sessions, {
          attachments,
        }),
      );
    }),
  );

  router.post(
    "/:id/fork",
    asyncRoute(async (req, res) => {
      const body = req.body as { seq?: unknown };
      const seq = parseForkSeqBody(body.seq);
      if (typeof seq === "object") {
        res.status(400).json({ error: seq.error });
        return;
      }

      const id = await forkConversation(req.params.id, { seq });
      res.status(201).json({ id });
    }),
  );

  router.post(
    "/:id/interrupt",
    asyncRoute(async (req, res) => {
      const body = req.body as { prompt?: unknown };
      const prompt =
        typeof body.prompt === "string" ? body.prompt.trim() : "";
      if (!prompt) {
        res.status(400).json({ error: "prompt is required" });
        return;
      }

      const conversationId = req.params.id;

      assertGuestAllowsAgentLaunch(GUEST_REFUSED_CONVERSATION_PROMPT);

      const activeRun = sessions.getActiveRun(conversationId);
      if (activeRun) {
        await cancelUntilSettled(sessions, conversationId, activeRun);
      }

      respondWithConversationMessage(
        res,
        await postConversationMessage(conversationId, prompt, sessions),
      );
    }),
  );

  return router;
}
