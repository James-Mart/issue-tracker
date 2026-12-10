import { Router, type RequestHandler } from "express";
import { basename } from "path";
import { mergeStory } from "../services/merge-story.js";
import { openStoryPullRequest } from "../services/open-story-pull-request.js";
import {
  CONVERSATION_CHANNELS,
  type CommentInput,
  type ConversationChannel,
  type CreateInput,
  formatZodError,
  type IssuePatch,
  mergeStoryBodySchema,
  openPullRequestBodySchema,
  isInclusionThreadEvent,
  threadEventRequestSchema,
} from "../schemas.js";
import { uploadAttachment } from "../middleware/upload-attachment.js";
import {
  agentSessions,
  type AgentSessions,
} from "../services/agent-sessions.js";
import {
  getAttachment,
  listAttachments,
  postAttachment,
  removeAttachment,
} from "../services/attachments.js";
import {
  getValidationCapture,
  listValidationCaptures,
} from "../services/validation-captures.js";
import {
  getIdeaFile,
  listIdeaFiles,
  putIdeaFile,
  removeIdeaFile,
} from "../services/idea-files.js";
import { IssueError } from "../services/errors.js";
import { PLACEMENT_ACTIONS } from "../schemas/placement-chain.js";
import type { EffortPlacementAction } from "../../src/features/issues/lib/placement-actions.js";
import {
  placeOutline,
  startEffortOutlineDecompose,
} from "../services/effort-placement.js";
import {
  findAgentRunsWorkRoot,
  listAgentRunEvents,
  listAgentRunsForIssue,
} from "../services/agent-runs.js";
import {
  listStageRuns,
  stageDiagramsForConversations,
} from "../services/stage-runs.js";
import { isStageRunStage } from "../../src/features/issues/lib/stage-runs.js";
import {
  assertEmptyDescribeBody,
  startDescriber,
} from "../services/effort-describer.js";
import {
  isEffortDirectory,
  readEffort,
  requireEffortDirectory,
} from "../services/effort-store.js";
import { removeEffort } from "../services/effort-deletion.js";
import {
  parseEffortPlanningSessionRequest,
  startEffortPlanningSession,
} from "../services/effort-planning-session.js";
import {
  createEffort,
  effortCreateInput,
  patchEffort,
  readEffortDetail,
} from "../services/efforts.js";
import {
  appendComment,
  create,
  list,
  read,
  readAll,
  readIssueOrThrow,
  remove,
} from "../services/issues.js";
import { listTag } from "../services/issues-list-tag.js";
import { implementingOverlayFacts } from "../services/implementing-status.js";
import { patchIssue } from "../services/root-merge-settings.js";
import {
  appendThreadEvent,
  setThreadInclusion,
} from "../services/thread-events.js";
import {
  onQuestionComment,
  retryQuestionResearcher,
} from "../services/question-researcher.js";
import { editComment } from "../services/comment-edit.js";
import { enrichCommentsForRead } from "../services/researcher-runs.js";
import {
  clearWorkQueueFields,
  createIssueChannelSession,
  startFirstPrompt,
} from "../services/conversations.js";
import {
  appendUpdateFromMergeBase,
  UPDATE_FROM_MERGE_BASE_NO_BRANCH_ERROR,
  UPDATE_FROM_MERGE_BASE_NO_MERGE_BASE_ERROR,
  UPDATE_FROM_MERGE_BASE_OPEN_TASK_ERROR,
} from "../services/merge-base-task.js";
import { moveStory } from "../services/move-story.js";
import { assertEmptyPushBody, pushStory } from "../services/push-story.js";
import {
  storyCommitSync,
  syncTasksFromCommits,
} from "../services/story-commit-sync.js";
import {
  launchCommitSyncCheck,
  recordCommitSyncOutlineCheckAction,
} from "../services/story-commit-sync-check.js";
import { drainWorkQueue } from "../services/work-queue-launcher.js";
import { MERGED_STORY_APPEND_ERROR } from "../services/append.js";
import { requireProjectWorkspace } from "../services/project-workspace.js";
import { readIssueChange, readIssueChangeFile } from "../services/change.js";
import {
  outlineDiff,
  outlineForView,
  parseEffortOutlineVersion,
} from "../services/effort-outline.js";
import {
  concludeEffort,
  parseConcludeEffortRequest,
} from "../services/effort-conclude.js";
import {
  parseDecomposeRequest,
  parseDeriveRequest,
  parsePlacementRequest,
} from "../services/effort-placement-session.js";
import {
  assertEmptyOutlineDraftApprove,
  parseOutlineDraftBody,
  replaceOutlineDraft,
} from "../services/outline-draft.js";
import { settleOutlineDraft } from "../services/outline-draft-gate.js";
import {
  applyArchivedListQuery,
  parseArchivedListQuery,
} from "../services/archived-list.js";
import { ancestorChain } from "../services/subtree.js";
import {
  removeStoryWorktree,
  setupStoryWorktree,
} from "../services/worktree.js";
import { dequeueWorkRoot } from "../services/dequeue-work-root.js";
import { deriveWorkRoot } from "../services/derive-work-root.js";
import { enqueueWorkRoot } from "../services/enqueue-work-root.js";
import { parkWorkRoot } from "../services/park-work-root.js";
import { reorderQueuePosition } from "../services/reorder-queue-position.js";
import { resumeParkedWorkRoot } from "../services/resume-work-root.js";
import {
  assertEmptyStartBody,
  startStackedStory,
} from "../services/start-stacked-story.js";

const DEFAULT_TITLE = "New conversation";

const asyncRoute =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

function parseChannelParam(raw: string): ConversationChannel {
  if ((CONVERSATION_CHANNELS as readonly string[]).includes(raw)) {
    return raw as ConversationChannel;
  }
  throw new IssueError(
    "validation",
    `channel must be one of ${CONVERSATION_CHANNELS.join(", ")}`,
  );
}

function projectIdForIssue(issueId: string): string {
  if (isEffortDirectory(issueId)) return readEffort(issueId).partOf;
  const { issues } = readAll();
  return ancestorChain(issueId, issues)[0]!.id;
}

function outlineServiceError(error: unknown): never {
  if (error instanceof IssueError) throw error;
  throw new IssueError(
    "validation",
    error instanceof Error ? error.message : String(error),
  );
}

function outlineVersionQuery(raw: unknown, name: string): number {
  if (typeof raw !== "string" || raw === "") {
    throw new IssueError("validation", `${name} is required`);
  }
  try {
    return parseEffortOutlineVersion(raw);
  } catch (error) {
    outlineServiceError(error);
  }
}

export function createIssuesRouter(
  sessions: AgentSessions = agentSessions,
): Router {
  const router = Router();

  router.get(
    "/",
    asyncRoute((req, res) => {
      const archived = parseArchivedListQuery(req.query.archived);
      const overlay = implementingOverlayFacts();
      const tag = listTag(overlay, archived);
      if (tag) {
        res.set("ETag", tag);
        if (req.fresh) {
          res.status(304).end();
          return;
        }
      }
      res.json(applyArchivedListQuery(list(overlay), archived));
    }),
  );

  router.get(
    "/:id",
    asyncRoute((req, res) => {
      if (isEffortDirectory(req.params.id)) {
        res.json(readEffortDetail(req.params.id, sessions));
        return;
      }
      res.json(read(req.params.id));
    }),
  );

  router.get(
    "/:id/outline/body",
    asyncRoute((req, res) => {
      const version = outlineVersionQuery(req.query.version, "version");
      requireEffortDirectory(req.params.id);
      try {
        res.json(outlineForView(req.params.id, version));
      } catch (error) {
        outlineServiceError(error);
      }
    }),
  );

  router.get(
    "/:id/outline/diff",
    asyncRoute((req, res) => {
      requireEffortDirectory(req.params.id);
      const from = outlineVersionQuery(req.query.from, "from");
      const to = outlineVersionQuery(req.query.to, "to");
      let diff: string;
      try {
        diff = outlineDiff(req.params.id, from, to);
      } catch (error) {
        outlineServiceError(error);
      }
      res.json({ from, to, diff });
    }),
  );

  router.post(
    "/:id/outline/decompose",
    asyncRoute(async (req, res) => {
      const effort = readEffort(req.params.id);
      const request = parseDecomposeRequest(req.body);
      requireProjectWorkspace(effort.partOf);
      const meta = await startEffortOutlineDecompose(effort.id, request, sessions);
      res.status(201).json({
        id: meta.id,
        title: meta.title,
        model: meta.model,
      });
    }),
  );

  router.post(
    "/:id/outline/describe",
    asyncRoute(async (req, res) => {
      const effort = readEffort(req.params.id);
      assertEmptyDescribeBody(req.body);
      requireProjectWorkspace(effort.partOf);
      res.status(201).json(await startDescriber(effort.id, sessions));
    }),
  );

  const placeEffortOutline =
    (action: EffortPlacementAction): RequestHandler =>
    async (req, res) => {
      const effort = readEffort(req.params.id);
      const request = parsePlacementRequest(action, req.body);
      requireProjectWorkspace(effort.partOf);
      res
        .status(201)
        .json(await placeOutline(effort.id, req.params.rootId, request, sessions));
    };

  for (const action of [...PLACEMENT_ACTIONS, "redecompose"] as const) {
    router.post(`/:id/roots/:rootId/${action}`, asyncRoute(placeEffortOutline(action)));
  }

  router.post(
    "/:id/roots/:rootId/derive",
    asyncRoute(async (req, res) => {
      const effort = readEffort(req.params.id);
      const request = parseDeriveRequest(req.body);
      res.status(201).json(await deriveWorkRoot(effort.id, req.params.rootId, request, sessions));
    }),
  );

  router.post(
    "/:id/planning/sessions",
    asyncRoute(async (req, res) => {
      const request = parseEffortPlanningSessionRequest(req.body);
      requireProjectWorkspace(readEffort(req.params.id).partOf);
      const meta = await startEffortPlanningSession(req.params.id, request, sessions);
      res.status(201).json({
        id: meta.id,
        title: meta.title,
        model: meta.model,
      });
    }),
  );

  router.post(
    "/:id/conclude",
    asyncRoute(async (req, res) => {
      const request = parseConcludeEffortRequest(req.body);
      const result = await concludeEffort(req.params.id, request, sessions);
      res.status(201).json(result);
    }),
  );

  router.put(
    "/:id/outline-draft",
    asyncRoute(async (req, res) => {
      const body = parseOutlineDraftBody(req.body);
      const draft = await replaceOutlineDraft(req.params.id, body);
      res.json(draft);
    }),
  );

  router.post(
    "/:id/outline-draft/approve",
    asyncRoute(async (req, res) => {
      assertEmptyOutlineDraftApprove(req.body);
      const check = await settleOutlineDraft(req.params.id, "yes", sessions);
      await drainWorkQueue(sessions);
      res.json(check);
    }),
  );

  router.delete(
    "/:id/outline-draft",
    asyncRoute(async (req, res) => {
      await settleOutlineDraft(req.params.id, "not-now");
      await drainWorkQueue(sessions);
      res.status(204).end();
    }),
  );

  router.get(
    "/:id/comments",
    asyncRoute(async (req, res) => {
      res.json(await enrichCommentsForRead(req.params.id));
    }),
  );

  router.get(
    "/:id/change",
    asyncRoute(async (req, res) => {
      res.json(await readIssueChange(req.params.id));
    }),
  );

  router.get(
    "/:id/change/file",
    asyncRoute(async (req, res) => {
      const path = req.query.path;
      const sha = req.query.sha;
      if (typeof path !== "string" || !path) {
        throw new IssueError("validation", "path is required");
      }
      if (typeof sha !== "string" || !sha) {
        throw new IssueError("validation", "sha is required");
      }
      res.json(await readIssueChangeFile(req.params.id, sha, path));
    }),
  );

  router.get(
    "/:id/stage-runs",
    asyncRoute((req, res) => {
      const raw = req.query.stage;
      const stage = Array.isArray(raw) ? raw[0] : raw;
      if (typeof stage !== "string" || !isStageRunStage(stage)) {
        throw new IssueError("validation", "stage must be outline or workRoot");
      }
      res.json({ runs: listStageRuns(req.params.id, stage) });
    }),
  );

  router.get(
    "/:id/agent-runs",
    asyncRoute((req, res) => {
      const issueId = req.params.id;
      const { issues } = readAll();
      if (!issues.some((item) => item.id === issueId)) readIssueOrThrow(issueId);
      const runs = listAgentRunsForIssue(issueId, issues);
      const workRoot = findAgentRunsWorkRoot(issueId, issues);
      const stageDiagrams = stageDiagramsForConversations(
        runs.map((run) => run.conversationId),
      );
      res.json({
        runs,
        ...(workRoot ? { workRoot } : {}),
        ...(Object.keys(stageDiagrams).length > 0 ? { stageDiagrams } : {}),
      });
    }),
  );

  router.get(
    "/:id/agent-runs/:delegationId/events",
    asyncRoute((req, res) => {
      const issueId = req.params.id;
      const delegationId = req.params.delegationId;
      readIssueOrThrow(issueId);
      const events = listAgentRunEvents(issueId, delegationId);
      if (!events) {
        throw new IssueError(
          "not_found",
          `unknown agent run "${delegationId}"`,
        );
      }
      res.json({ events });
    }),
  );

  router.post(
    "/:id/queue",
    asyncRoute(async (req, res) => {
      res.json(await enqueueWorkRoot(req.params.id, sessions));
    }),
  );

  router.delete(
    "/:id/queue",
    asyncRoute(async (req, res) => {
      res.json(await dequeueWorkRoot(req.params.id));
    }),
  );

  router.post(
    "/:id/queue/park",
    asyncRoute(async (req, res) => {
      res.json(await parkWorkRoot(req.params.id, sessions));
    }),
  );

  router.post(
    "/:id/queue/resume",
    asyncRoute(async (req, res) => {
      const note = (req.body as { note?: unknown } | undefined)?.note;
      if (note !== undefined && typeof note !== "string") {
        throw new IssueError("validation", "note must be a string");
      }
      res.json(
        await resumeParkedWorkRoot(req.params.id, sessions, note?.trim() || undefined),
      );
    }),
  );

  router.put(
    "/:id/queue/position",
    asyncRoute(async (req, res) => {
      const index = (req.body as { index?: unknown } | undefined)?.index;
      if (typeof index !== "number" || !Number.isInteger(index)) {
        throw new IssueError("validation", "index must be an integer");
      }
      res.json(await reorderQueuePosition(req.params.id, index));
    }),
  );

  router.post(
    "/:id/channels/:channel/sessions",
    asyncRoute(async (req, res) => {
      const issueId = req.params.id;
      const channel = parseChannelParam(req.params.channel);
      const body = req.body as {
        model?: unknown;
        title?: unknown;
        message?: unknown;
      };
      const model =
        typeof body.model === "string" ? body.model.trim() : "";
      if (!model) {
        res.status(400).json({ error: "model is required" });
        return;
      }
      const title =
        typeof body.title === "string" && body.title.trim()
          ? body.title.trim()
          : DEFAULT_TITLE;
      const message =
        typeof body.message === "string" ? body.message.trim() : "";

      const projectId = projectIdForIssue(issueId);
      requireProjectWorkspace(projectId);

      const { meta: created, firstPrompt } = await createIssueChannelSession(
        {
          projectId,
          title,
          model,
          issueId,
          channel,
          ...(message ? { message } : {}),
        },
        sessions,
      );

      // Run start is outside serialize: sendPrompt → updateMeta(agentId) would
      // deadlock if nested inside the conversations write chain.
      const started = firstPrompt
        ? await startFirstPrompt(created.id, firstPrompt, sessions)
        : undefined;
      if (channel === "implementing") {
        await clearWorkQueueFields(issueId);
      }
      if (started && !started.ok) {
        res.status(502).json({ error: started.message });
        return;
      }

      res.status(201).json({ id: created.id });
    }),
  );

  router.get(
    "/:id/attachments",
    asyncRoute((req, res) => {
      res.json(listAttachments(req.params.id));
    }),
  );

  router.post(
    "/:id/attachments",
    uploadAttachment,
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file) {
        throw new IssueError("validation", "file is required");
      }
      const name = basename(file.originalname);
      const replace = req.query.replace === "true";
      const { meta, created } = await postAttachment(
        req.params.id,
        name,
        file.buffer,
        { replace },
      );
      res.status(created ? 201 : 200).json(meta);
    }),
  );

  router.get(
    "/:id/attachments/:name",
    asyncRoute(async (req, res) => {
      const { meta, bytes } = await getAttachment(
        req.params.id,
        req.params.name,
      );
      res.type(meta.mime);
      res.send(bytes);
    }),
  );

  router.delete(
    "/:id/attachments/:name",
    asyncRoute(async (req, res) => {
      await removeAttachment(req.params.id, req.params.name);
      res.status(204).end();
    }),
  );

  router.get(
    "/:id/validation",
    asyncRoute((req, res) => {
      res.json(listValidationCaptures(req.params.id));
    }),
  );

  router.get(
    "/:id/validation/:name",
    asyncRoute(async (req, res) => {
      const { meta, bytes } = await getValidationCapture(
        req.params.id,
        req.params.name,
      );
      res.type(meta.mime);
      res.send(bytes);
    }),
  );

  router.get(
    "/:id/idea/files",
    asyncRoute((req, res) => {
      res.json(listIdeaFiles(req.params.id));
    }),
  );

  router.post(
    "/:id/idea/files",
    uploadAttachment,
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file) {
        throw new IssueError("validation", "file is required");
      }
      const meta = await putIdeaFile(
        req.params.id,
        basename(file.originalname),
        file.buffer,
      );
      res.status(201).json(meta);
    }),
  );

  router.get(
    "/:id/idea/files/:name",
    asyncRoute(async (req, res) => {
      const { meta, bytes } = await getIdeaFile(req.params.id, req.params.name);
      res.type(meta.mime);
      res.send(bytes);
    }),
  );

  router.delete(
    "/:id/idea/files/:name",
    asyncRoute(async (req, res) => {
      await removeIdeaFile(req.params.id, req.params.name);
      res.status(204).end();
    }),
  );

  router.post(
    "/",
    asyncRoute(async (req, res) => {
      const effort = effortCreateInput(req.body);
      if (effort) {
        res.status(201).json(await createEffort(effort));
        return;
      }
      const record = await create(req.body as CreateInput);
      res.status(201).json(record);
    }),
  );

  router.patch(
    "/:id/comments/:commentId",
    asyncRoute(async (req, res) => {
      const message = await editComment(
        req.params.id,
        req.params.commentId,
        req.body,
        { role: "human" },
      );
      res.json(message);
    }),
  );

  router.post(
    "/:id/comments",
    asyncRoute(async (req, res) => {
      const issueId = req.params.id;
      const message = await appendComment(issueId, req.body as CommentInput);
      const projectId = projectIdForIssue(issueId);
      res.status(201).json(message);
      // A failed launch shows on the thread's researcher state, not on this response.
      onQuestionComment(issueId, message, projectId, sessions).catch((err: unknown) => {
        console.error(`researcher launch failed for comment ${message.id}:`, err);
      });
    }),
  );

  router.post(
    "/:id/threads/:threadId/researcher/retry",
    asyncRoute(async (req, res) => {
      await retryQuestionResearcher(
        req.params.id,
        req.params.threadId,
        projectIdForIssue(req.params.id),
        sessions,
      );
      res.status(204).end();
    }),
  );

  router.post(
    "/:id/threads/:threadId/events",
    asyncRoute(async (req, res) => {
      const parsed = threadEventRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new IssueError(
          "validation",
          formatZodError(parsed.error, "invalid thread event"),
        );
      }
      const by = {
        role: "human" as const,
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      };
      const setsInclusion = isInclusionThreadEvent(parsed.data.event);
      const result = setsInclusion
        ? await setThreadInclusion(
            req.params.id,
            req.params.threadId,
            parsed.data.event === "included",
            by,
          )
        : await appendThreadEvent(req.params.id, req.params.threadId, {
            event: parsed.data.event,
            ...(parsed.data.body !== undefined ? { body: parsed.data.body } : {}),
            by,
          });
      res.status(201).json(result);
    }),
  );

  router.post(
    "/:id/update-from-merge-base",
    asyncRoute(async (req, res) => {
      const storyId = req.params.id;
      try {
        const summary = await appendUpdateFromMergeBase(storyId);
        const taskId = summary.created[0];
        if (!taskId) {
          throw new IssueError(
            "conflict",
            "update-from-merge-base created no task",
          );
        }
        res.status(201).json(read(taskId));
      } catch (err) {
        if (err instanceof IssueError && err.code === "validation") {
          const msg = err.message;
          if (
            msg === MERGED_STORY_APPEND_ERROR(storyId) ||
            msg === UPDATE_FROM_MERGE_BASE_NO_BRANCH_ERROR(storyId) ||
            msg === UPDATE_FROM_MERGE_BASE_NO_MERGE_BASE_ERROR(storyId) ||
            msg === UPDATE_FROM_MERGE_BASE_OPEN_TASK_ERROR(storyId)
          ) {
            res.status(409).json({ error: msg });
            return;
          }
        }
        throw err;
      }
    }),
  );

  router.get(
    "/:id/commit-sync",
    asyncRoute(async (req, res) => {
      res.json(await storyCommitSync(req.params.id));
    }),
  );

  router.post(
    "/:id/sync-from-commits",
    asyncRoute(async (req, res) => {
      const result = await syncTasksFromCommits(req.params.id, sessions);
      if (result.commitSyncCheck?.status === "checking") {
        await launchCommitSyncCheck(req.params.id, sessions);
      }
      res.status(201).json({ created: result.created });
    }),
  );

  router.post(
    "/:id/outline-check/:action",
    asyncRoute(async (req, res) => {
      const check = await recordCommitSyncOutlineCheckAction(
        req.params.id,
        req.params.action,
        req.body,
        sessions,
      );
      await drainWorkQueue(sessions);
      res.json(check);
    }),
  );

  router.post(
    "/:id/move-story",
    asyncRoute(async (req, res) => {
      const target = (req.body as { target?: unknown })?.target;
      if (typeof target !== "string" || !target) {
        res.status(400).json({ error: "target is required" });
        return;
      }
      const result = await moveStory(req.params.id, target);
      res.json(result);
    }),
  );

  router.post(
    "/:id/worktree/remove",
    asyncRoute(async (req, res) => {
      const storyId = req.params.id;
      const issue = readIssueOrThrow(storyId);
      if (issue.kind !== "story") {
        throw new IssueError("validation", `issue "${storyId}" is not a Story`);
      }
      const body = req.body as { discard?: unknown };
      const discard = body.discard === true;
      await removeStoryWorktree(storyId, { discard });
      res.status(204).end();
    }),
  );

  router.post(
    "/:id/worktree/setup",
    asyncRoute(async (req, res) => {
      const storyId = req.params.id;
      const issue = readIssueOrThrow(storyId);
      if (issue.kind !== "story") {
        throw new IssueError("validation", `issue "${storyId}" is not a Story`);
      }
      await setupStoryWorktree(storyId);
      res.status(204).end();
    }),
  );

  router.post(
    "/:id/push",
    asyncRoute(async (req, res) => {
      assertEmptyPushBody(req.body);
      res.json(await pushStory(req.params.id));
    }),
  );

  router.post(
    "/:id/merge",
    asyncRoute(async (req, res) => {
      const parsed = mergeStoryBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new IssueError(
          "validation",
          formatZodError(parsed.error, "invalid merge body"),
        );
      }
      await mergeStory(req.params.id, parsed.data);
      res.status(204).end();
    }),
  );

  router.post(
    "/:id/pull-request",
    asyncRoute(async (req, res) => {
      const parsed = openPullRequestBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new IssueError(
          "validation",
          formatZodError(parsed.error, "invalid pull request body"),
        );
      }
      res.json(
        await openStoryPullRequest(req.params.id, parsed.data.description),
      );
    }),
  );

  router.post(
    "/:id/start",
    asyncRoute(async (req, res) => {
      assertEmptyStartBody(req.body);
      res.json(await startStackedStory(req.params.id, sessions));
    }),
  );

  router.patch(
    "/:id",
    asyncRoute(async (req, res) => {
      if (isEffortDirectory(req.params.id)) {
        res.json(await patchEffort(req.params.id, req.body));
        return;
      }
      const record = await patchIssue(req.params.id, req.body as IssuePatch, {
        sessions,
      });
      res.json(record);
    }),
  );

  router.delete(
    "/:id",
    asyncRoute(async (req, res) => {
      const result = isEffortDirectory(req.params.id)
        ? await removeEffort(req.params.id)
        : await remove(req.params.id);
      res.json(result);
    }),
  );

  return router;
}
