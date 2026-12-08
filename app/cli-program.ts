import { readFileSync } from "fs";
import { format } from "util";
import { Command, CommanderError, Option } from "commander";
import { parse as parseYaml } from "yaml";
import { list, readAll, update } from "./server/services/issues.js";
import { KINDS } from "./server/issue-constants.js";
import {
  type DerivedState,
  type IssueRecord,
} from "./server/schemas.js";
import { outlineIssues, visibleIssues } from "./server/services/archived-visibility.js";
import { appendTasks } from "./server/services/append.js";
import { appendUpdateFromMergeBase } from "./server/services/merge-base-task.js";
import { syncTasksFromCommits } from "./server/services/story-commit-sync.js";
import { startStackedStory } from "./server/services/start-stacked-story.js";
import { agentSessions } from "./server/services/agent-sessions.js";
import { deriveWorkRoot } from "./server/services/derive-work-root.js";
import { parseDeriveRequest } from "./server/services/effort-placement-session.js";
import { SHAPE_GATES, type ShapeGate } from "./server/schemas/work-root-proposal.js";
import {
  attachStoryWorktree,
  createStoryWorktree,
  removeStoryWorktree,
  setupStoryWorktree,
} from "./server/services/worktree.js";
import { apply } from "./server/services/apply.js";
import {
  parseApplyDoc,
  isStoryDoc,
  type ApplyDoc,
} from "./server/services/apply-schema.js";
import { bySequence, stackedOnSubtree } from "./server/order.js";
import {
  assertScopeVisible,
  effortRoots,
  resolveBoardScope,
  scopeIssueIds,
  type BoardScope,
} from "./server/scope.js";
import { effortIds, readEffort } from "./server/services/effort-store.js";
import { CHIP_UNSET } from "./server/services/merge-base.js";
import { formatSummary, summarize } from "./server/services/summary.js";
import { hasAttention } from "./server/kind.js";
import { registerKindAdd } from "./cli-create.js";
import { registerDiscriminatorCommands } from "./cli-discriminator.js";
import { registerEffortCommands } from "./cli-effort.js";
import { registerPinCommands } from "./cli-pin.js";
import { bindCliStdin, readCliFileArg } from "./cli-io.js";
import {
  askReviewQuestion,
  humanDone,
  reportReversal,
  reportRuntimeFailure,
  requestHuman,
} from "./server/services/human-handoff.js";
import { assertKind, registerKindGetSet } from "./cli-kind.js";
import { registerBareIdOps, registerKindOps } from "./cli-ops.js";
import { registerReviewOutlineCheckCommands } from "./cli-review-outline-check.js";
import { registerReviewStandardsCommands } from "./cli-review-standards.js";
import { registerRootProposalCommands } from "./cli-root-proposal.js";
import { taskHeadCommit } from "./server/services/commit-sha.js";
import { recordTaskCommit } from "./server/services/task-commit-record.js";
import { resolveTaskModel } from "./server/services/task-model.js";
import { labelStoredModelId } from "./server/services/built-in-model-pins.js";
import { refreshCatalogIfStale } from "./server/services/model-pins.js";
import { refreshStorePathsFromEnv } from "./server/config.js";
import { DELETED_FIELD_VERBS } from "./deleted-field-verbs.js";

type Run = (action: () => unknown) => Promise<void>;

type RootRecord = Extract<IssueRecord, { kind: "root" }>;
type StoryRecord = Extract<IssueRecord, { kind: "story" }>;
type TaskRecord = Extract<IssueRecord, { kind: "task" }>;
// Shared context for the `tree` renderer: the children of each parent bucketed
// by kind, and the derived state. Tasks are pre-sorted into their execution
// sequence; Story stacks are ordered via `stackedOnSubtree` per root.
interface TreeContext {
  storiesOf: Map<string, StoryRecord[]>;
  tasksOf: Map<string, TaskRecord[]>;
  storyById: Map<string, StoryRecord>;
  derived: Record<string, DerivedState>;
}

function buildTreeContext(
  issues: IssueRecord[],
  derived: Record<string, DerivedState>,
): TreeContext {
  const storiesOf = new Map<string, StoryRecord[]>();
  const tasksOf = new Map<string, TaskRecord[]>();
  const storyById = new Map<string, StoryRecord>();
  for (const issue of issues) {
    if (issue.kind === "story") {
      storyById.set(issue.id, issue);
      const bucket = storiesOf.get(issue.partOf) ?? [];
      bucket.push(issue);
      storiesOf.set(issue.partOf, bucket);
    } else if (issue.kind === "task") {
      const bucket = tasksOf.get(issue.partOf) ?? [];
      bucket.push(issue);
      tasksOf.set(issue.partOf, bucket);
    }
  }
  for (const bucket of tasksOf.values()) bucket.sort(bySequence);
  return { storiesOf, tasksOf, storyById, derived };
}

// The git-stack depth of a Story within its container: how many `stackedOn`
// hops it takes to reach a root Story. Drives the extra indentation a stacked
// Story gets under the one it forks from.
function storyDepth(
  story: StoryRecord,
  inSet: Set<string>,
  storyById: Map<string, StoryRecord>,
): number {
  let depth = 0;
  let current = story;
  const seen = new Set<string>();
  while (current.stackedOn && inSet.has(current.stackedOn) && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = storyById.get(current.stackedOn);
    if (!parent) break;
    current = parent;
    depth += 1;
  }
  return depth;
}

function nodeLine(
  indent: number,
  kind: string,
  id: string,
  title: string,
  chips: string[],
): string {
  const pad = "  ".repeat(indent);
  const label = title ? `  ${title}` : "";
  const tail = chips.length > 0 ? `  [${chips.join(" ")}]` : "";
  return `${pad}${kind} ${id}${label}${tail}`;
}

function attentionChip(issue: IssueRecord): string[] {
  if (!hasAttention(issue) || !issue.needsAttention) return [];
  return [`attention=${issue.attentionReason ?? "(no reason)"}`];
}

function labelsChip(issue: { labels?: string[] }): string[] {
  if (!issue.labels?.length) return [];
  return [`labels=${issue.labels.join(",")}`];
}

function rootChips(root: RootRecord, derived: Record<string, DerivedState>): string[] {
  const d = derived[root.id];
  const chips = [`mergeBase=${root.mergeBaseOverride ?? CHIP_UNSET}`];
  if (d?.mergePolicy) chips.push(`mergePolicy=${d.mergePolicy}`);
  if (root.source) chips.push(`source=${root.source}`);
  if (d?.merged) chips.push("merged");
  if (d?.superseded) chips.push("superseded");
  if (d?.behind) chips.push("behind");
  if (d?.hasRunnableStory) chips.push("hasRunnableStory");
  if (root.releasedAt) chips.push("released");
  if (root.workQueuedAt) chips.push("queued");
  return chips;
}

function storyChips(story: StoryRecord, derived: Record<string, DerivedState>): string[] {
  const d = derived[story.id];
  const chips: string[] = [];
  if (d?.storyStatus) chips.push(`status=${d.storyStatus}`);
  if (story.review) chips.push(`review=${story.review}`);
  if (story.review && d?.reviewCurrent === false) chips.push("stale");
  if (story.needsRebase) chips.push(`needsRebase=${story.needsRebase}`);
  if (story.retro) chips.push(`retro=${story.retro}`);
  chips.push(`mergeBase=${d?.mergeBase ?? CHIP_UNSET}`);
  chips.push(`branch=${story.branchName ?? CHIP_UNSET}`);
  if (story.prUrl) chips.push(`pr=${story.prUrl}`);
  if (story.merged) chips.push("merged");
  if (d?.blocked) chips.push("blocked");
  if (d?.behind) chips.push("behind");
  if (d?.storyStatus === "not-started") {
    if (d.top) chips.push("top");
    if (d.startRequested) chips.push("startRequested");
    if (d.awaitingStart) chips.push("awaitingStart");
  }
  return [...chips, ...labelsChip(story), ...attentionChip(story)];
}

function taskChips(task: TaskRecord, derived: Record<string, DerivedState>): string[] {
  const d = derived[task.id];
  const chips = [`status=${task.status}`];
  if (task.resolvedModel) chips.push(`model=${labelStoredModelId(task.resolvedModel)}`);
  const head = taskHeadCommit(task);
  if (head) chips.push(`sha=${head.slice(0, 7)}`);
  if (d?.blocked) chips.push("blocked");
  if (d?.behind) chips.push("behind");
  return [...chips, ...attentionChip(task)];
}

// Render one Story line plus its Tasks (no stacked child Stories).
function renderStory(story: StoryRecord, indent: number, ctx: TreeContext): string[] {
  const lines = [
    nodeLine(indent, "story", story.id, story.title, storyChips(story, ctx.derived)),
  ];
  for (const task of ctx.tasksOf.get(story.id) ?? []) {
    lines.push(
      nodeLine(indent + 1, "task", task.id, task.title, taskChips(task, ctx.derived)),
    );
  }
  return lines;
}

// Render an ordered Story stack (base Story + stacked descendants) with
// indentation from `stackedOn` depth.
function renderStoryStack(
  stories: StoryRecord[],
  baseIndent: number,
  ctx: TreeContext,
): string[] {
  const inSet = new Set(stories.map((s) => s.id));
  const lines: string[] = [];
  for (const story of stories) {
    const level = baseIndent + storyDepth(story, inSet, ctx.storyById);
    lines.push(...renderStory(story, level, ctx));
  }
  return lines;
}

function renderStoryStackFromRoot(
  root: StoryRecord,
  baseIndent: number,
  ctx: TreeContext,
): string[] {
  return renderStoryStack(
    stackedOnSubtree(ctx.storiesOf.get(root.partOf) ?? [], root.id),
    baseIndent,
    ctx,
  );
}

// Render the Story stacks of a work root starting at `indent`.
function renderContainedStories(containerId: string, indent: number, ctx: TreeContext): string[] {
  const containerStories = ctx.storiesOf.get(containerId) ?? [];
  const inSet = new Set(containerStories.map((s) => s.id));
  const roots = containerStories
    .filter((s) => !s.stackedOn || !inSet.has(s.stackedOn))
    .sort(bySequence);
  return roots.flatMap((root) => renderStoryStackFromRoot(root, indent, ctx));
}

// A work root has no title of its own; its line is its id and chips.
function renderRoot(root: RootRecord, indent: number, ctx: TreeContext): string[] {
  return [
    nodeLine(indent, "root", root.id, "", rootChips(root, ctx.derived)),
    ...renderContainedStories(root.id, indent + 1, ctx),
  ];
}

function renderEffort(
  effortId: string,
  issues: IssueRecord[],
  ctx: TreeContext,
  indent = 0,
): string[] {
  const effort = readEffort(effortId);
  const chips = [...(effort.archived ? ["archived"] : []), ...labelsChip(effort)];
  return [
    nodeLine(indent, "effort", effort.id, effort.title, chips),
    ...effortRoots(issues, effortId).flatMap((root) => renderRoot(root, indent + 1, ctx)),
  ];
}

// A Project's tree is its Efforts, each with its work roots.
function renderProjects(
  issues: IssueRecord[],
  ctx: TreeContext,
  showArchived: boolean,
  projectId?: string,
): string[] {
  const efforts = effortIds()
    .map(readEffort)
    .filter((effort) => showArchived || !effort.archived);
  const projects = issues
    .filter((issue): issue is Extract<IssueRecord, { kind: "project" }> =>
      issue.kind === "project" && (!projectId || issue.id === projectId),
    )
    .sort(bySequence);

  const lines: string[] = [];
  for (const project of projects) {
    lines.push(nodeLine(0, "project", project.id, project.title, []));
    for (const effort of efforts) {
      if (effort.partOf !== project.id) continue;
      lines.push(...renderEffort(effort.id, issues, ctx, 1));
    }
  }
  return lines;
}

function renderTreeScope(
  scope: BoardScope,
  issues: IssueRecord[],
  ctx: TreeContext,
  showArchived: boolean,
): string[] {
  switch (scope.kind) {
    case "story":
      return renderStory(scope.story, 0, ctx);
    case "root": {
      const root = issues.find(
        (issue): issue is RootRecord => issue.id === scope.rootId && issue.kind === "root",
      );
      if (!root) throw new Error(`unknown work root "${scope.rootId}"`);
      return renderRoot(root, 0, ctx);
    }
    case "effort":
      return renderEffort(scope.effortId, issues, ctx);
    case "project":
      return renderProjects(issues, ctx, showArchived, scope.projectId);
    case "all":
      return renderProjects(issues, ctx, showArchived);
  }
}

// Render the subtree an `apply` doc is rooted at (Story or work root), so
// `apply` can echo the resulting shape the way `tree` would.
function renderApplyRoot(doc: ApplyDoc, issues: IssueRecord[], ctx: TreeContext): string[] {
  if (isStoryDoc(doc)) {
    const story = ctx.storyById.get(doc.story.id);
    return story ? renderStory(story, 0, ctx) : [];
  }
  const root = issues.find((i): i is RootRecord => i.id === doc.root.id && i.kind === "root");
  return root ? renderRoot(root, 0, ctx) : [];
}

type StoryReviewHandoff = {
  name: string;
  fileHelp: string;
  description: string;
  post: (storyId: string, body: string) => Promise<unknown>;
};

/** Register a story subcommand that posts the story-review comment body read from `--file`. */
function registerStoryReviewHandoff(
  kindCmd: Command,
  run: Run,
  handoff: StoryReviewHandoff,
): void {
  kindCmd
    .command(handoff.name)
    .argument("<storyId>", "story id")
    .requiredOption("--file <path>", handoff.fileHelp)
    .description(handoff.description)
    .action((storyId: string, opts: { file: string }) =>
      run(async () => handoff.post(storyId, readCliFileArg(opts.file))),
    );
}

function createIssueProgram(run: Run): Command {
  const program = new Command();
  program
    .name("issue")
    .description("File-backed Effort > work root > Story > Task tracker")
    .exitOverride()
    .showHelpAfterError();

  for (const kind of KINDS) {
    const kindCmd = registerKindGetSet(program, kind, run);
    registerKindAdd(kindCmd, kind, run);
    registerKindOps(kindCmd, kind, run);
    if (kind === "review") {
      registerReviewStandardsCommands(kindCmd, run);
      registerReviewOutlineCheckCommands(kindCmd, run);
    }
    if (kind === "root") {
      kindCmd
        .command("derive")
        .argument("<sourceRootId>", "the Effort's active work root")
        .addOption(
          new Option(
            "--shape-gate <gate>",
            "on (default) waits for Approve before Tasks are added; off fills at once",
          ).choices(SHAPE_GATES),
        )
        .option(
          "--second-proposal",
          "the secondary decomposer shapes a second proposal; needs --shape-gate on",
        )
        .description(
          "create an empty derived work root from its Effort's active work root, supersede that source, and start the decomposer shaping it; prints the derived work root's id",
        )
        .action(
          (sourceRootId: string, opts: { shapeGate?: ShapeGate; secondProposal?: boolean }) =>
            run(async () => {
              const source = assertKind("root", sourceRootId);
              const shaping = parseDeriveRequest(opts);
              console.log(
                await deriveWorkRoot(source.effort, source.id, shaping, agentSessions),
              );
            }),
        );
      registerRootProposalCommands(kindCmd, run);
    }
    if (kind === "task") {
      kindCmd
        .command("add-commit")
        .argument("<taskId>", "task id")
        .argument("<sha>", "full commit sha")
        .description(
          "record a commit on the task; an amend of the head commit (same parents) replaces it",
        )
        .action((taskId: string, sha: string) =>
          run(async () => {
            const detail = assertKind("task", taskId);
            const commits = await recordTaskCommit(detail, sha, readAll().issues);
            await update(taskId, { commits });
          }),
        );
      kindCmd
        .command("model")
        .argument("<taskId>", "task id")
        .description(
          "print the task's resolved model: its model pin, otherwise the implement cell at its judgment and verificationDifficulty",
        )
        .action((taskId: string) =>
          run(() => {
            assertKind("task", taskId);
            console.log(resolveTaskModel(taskId));
          }),
        );
    }
    if (kind === "story") {
      kindCmd
        .command("append")
        .argument("<storyId>", "story id")
        .argument("<file>", "path to the story-form apply doc")
        .description(
          "append tasks from a story-form apply doc onto an existing Story, including one that belongs to an Effort, without pruning; new tasks land at the tail; restated tasks upsert in place",
        )
        .action((storyId: string, file: string) =>
          run(async () => {
            const raw = parseYaml(readFileSync(file, "utf8"));
            const parsed = parseApplyDoc(raw);
            if (!parsed.ok) throw new Error(parsed.message);
            const summary = await appendTasks({ storyId, doc: parsed.doc });
            const line = (label: string, ids: string[]): string =>
              `${label}: ${ids.length}${ids.length ? ` (${ids.join(", ")})` : ""}`;
            console.log(line("created", summary.created));
            console.log(line("updated", summary.updated));

            const { issues, derived } = list();
            const treeLines = renderApplyRoot(
              parsed.doc,
              issues,
              buildTreeContext(issues, derived),
            );
            if (treeLines.length > 0) {
              console.log();
              console.log(treeLines.join("\n"));
            }
          }),
        );
      registerStoryReviewHandoff(kindCmd, run, {
        name: "request-human",
        fileHelp:
          "request body (path, or - for stdin); a Markdown bullet list of Secret, Input, and Observation items",
        description:
          "post a story-review human-request comment and set review to awaiting-human",
        post: requestHuman,
      });
      registerStoryReviewHandoff(kindCmd, run, {
        name: "report-runtime-failure",
        fileHelp:
          "observation body (path, or - for stdin): what the runtime check exercised, what the Story required, and what happened",
        description:
          "post a story-review runtime-failure comment, raise needsAttention (Runtime check failed), and unset review",
        post: reportRuntimeFailure,
      });
      registerStoryReviewHandoff(kindCmd, run, {
        name: "report-reversal",
        fileHelp:
          "reversal body (path, or - for stdin): each diff finding and the human-directed change it would undo or rework",
        description:
          "post a story-review reversal comment, raise needsAttention (Would reverse your change), and unset review",
        post: reportReversal,
      });
      registerStoryReviewHandoff(kindCmd, run, {
        name: "ask-review-question",
        fileHelp:
          "question body (path, or - for stdin): what story review cannot tell about the human's guidance or whether a finding would reverse their change",
        description:
          "post a story-review review-question comment and raise needsAttention (Story review has a question); review is unchanged",
        post: askReviewQuestion,
      });
      kindCmd
        .command("human-done")
        .argument("<storyId>", "story id")
        .option("--note <text>", "optional note stored as the human-response body")
        .description(
          "reply to the latest human-request with a human-response comment and clear review",
        )
        .action((storyId: string, opts: { note?: string }) =>
          run(() => humanDone(storyId, opts.note)),
        );
      kindCmd
        .command("start")
        .argument("<storyId>", "story id")
        .description(
          "kick off a stacked Story whose unmerged parent is ready to land, queueing its work root when idle",
        )
        .action((storyId: string) =>
          run(async () => {
            const result = await startStackedStory(storyId);
            console.log(`startRequestedAt: ${result.story.startRequestedAt}`);
            console.log(`queued: ${result.queued}`);
          }),
        );
      kindCmd
        .command("update-from-merge-base")
        .argument("<storyId>", "story id")
        .description(
          "append a predefined Task to merge the Story branch from its merge base",
        )
        .action((storyId: string) =>
          run(async () => {
            const summary = await appendUpdateFromMergeBase(storyId);
            const line = (label: string, ids: string[]): string =>
              `${label}: ${ids.length}${ids.length ? ` (${ids.join(", ")})` : ""}`;
            console.log(line("created", summary.created));
            console.log(line("updated", summary.updated));
          }),
        );
      kindCmd
        .command("sync-from-commits")
        .argument("<storyId>", "story id")
        .description(
          "append one done Task per Story branch commit no Task records yet",
        )
        .action((storyId: string) =>
          run(async () => {
            const { created } = await syncTasksFromCommits(storyId);
            console.log(
              `created: ${created.length}${created.length ? ` (${created.join(", ")})` : ""}`,
            );
          }),
        );
      const worktreeCmd = kindCmd
        .command("worktree")
        .description("create, attach, remove, or re-run setup for a Story worktree");
      worktreeCmd
        .command("create")
        .argument("<storyId>", "story id")
        .description(
          "create a new branch and worktree from the Story's derived mergeBase",
        )
        .action((storyId: string) =>
          run(async () => {
            const path = await createStoryWorktree(storyId);
            console.log(path);
          }),
        );
      worktreeCmd
        .command("attach")
        .argument("<storyId>", "story id")
        .description(
          "attach a worktree to the Story's existing branchName",
        )
        .action((storyId: string) =>
          run(async () => {
            const path = await attachStoryWorktree(storyId);
            console.log(path);
          }),
        );
      worktreeCmd
        .command("setup")
        .argument("<storyId>", "story id")
        .description(
          "re-run the Project setup command in the Story's existing worktree",
        )
        .action((storyId: string) =>
          run(async () => {
            const path = await setupStoryWorktree(storyId);
            console.log(path);
          }),
        );
      worktreeCmd
        .command("remove")
        .argument("<storyId>", "story id")
        .description("remove the Story's worktree checkout and clear worktreePath")
        .option(
          "--discard",
          "force removal even when uncommitted changes or unpushed commits exist",
        )
        .option(
          "--allow-active-run",
          "skip the live-implementing-run check",
        )
        .action((storyId: string, opts: { discard?: boolean; allowActiveRun?: boolean }) =>
          run(async () => {
            const path = await removeStoryWorktree(storyId, {
              discard: opts.discard === true,
              allowActiveRun: opts.allowActiveRun === true,
            });
            console.log(path);
          }),
        );
    }
  }

  registerEffortCommands(program, run);
  registerDiscriminatorCommands(program, run);
  registerPinCommands(program, run);
  registerBareIdOps(program, run);

  program
    .command("apply")
    .argument("<file>", "path to the nested YAML doc to apply")
    .description(
      "upsert a nested YAML tree: a work root in an existing Effort (project + effort + root), or one existing Story inside an Effort and its tasks (project + story); prunes within the declared root's subtree only",
    )
    .action((file) =>
      run(async () => {
        const raw = parseYaml(readFileSync(file, "utf8"));
        const parsed = parseApplyDoc(raw);
        if (!parsed.ok) throw new Error(parsed.message);
        const summary = await apply(parsed.doc);
        const line = (label: string, ids: string[]): string =>
          `${label}: ${ids.length}${ids.length ? ` (${ids.join(", ")})` : ""}`;
        console.log(line("created", summary.created));
        console.log(line("updated", summary.updated));
        console.log(line("deleted", summary.deleted));

        // Echo the resulting subtree the doc is rooted at, so callers don't have
        // to follow up with a separate `tree` invocation.
        const { issues, derived } = list();
        const treeLines = renderApplyRoot(parsed.doc, issues, buildTreeContext(issues, derived));
        if (treeLines.length > 0) {
          console.log();
          console.log(treeLines.join("\n"));
        }
      }),
    );

  program
    .command("summary")
    .argument("<id>", "issue id (task, story, root, review, effort, or project)")
    .description(
      "print the Project → … → target chain for agent bootstrap (e.g. Project → Effort, or Project → root → Story → Task)",
    )
    .action((id) =>
      run(() => {
        console.log(formatSummary(summarize(id)));
      }),
    );

  program
    .command("list")
    .description("print issues, derived state, and any problems as JSON")
    .argument(
      "[kind]",
      "filter to issues of this kind (project | root | story | task | review)",
    )
    .option(
      "--in <containerId>",
      "scope to project/effort/root/story subtree (task refused; omit for all projects)",
    )
    .option("--show-archived", "include archived work root / Story / Task issues")
    .addHelpText(
      "after",
      `
Output shape:
  issues    array of stored issue records (each carries kind)
  derived   object keyed by issue id (not an array); values hold blocked, storyStatus, rootStatus, merged, superseded, supersededBy, activeWorkRoot, reviewCurrent, mergeBase, mergePolicy, behind, top, awaitingStart, startRequested, hasRunnableStory
  problems  array of { id, message }
`,
    )
    .action((kind, opts) =>
      run(() => {
        if (kind !== undefined && !KINDS.includes(kind as (typeof KINDS)[number])) {
          throw new Error(
            `unknown kind "${kind}"; to scope by container use: issue list --in ${kind}`,
          );
        }
        const kindFilter = kind as (typeof KINDS)[number] | undefined;
        const full = list();
        // Resolve scope against the full graph so archived ids remain addressable,
        // then filter to the visible subset (unless --show-archived).
        const scope = resolveBoardScope(opts.in, full.issues, "list");
        const showArchived = Boolean(opts.showArchived);
        const inScope = scopeIssueIds(scope, full.issues);
        const scopedBeforeKind = visibleIssues(
          full.issues.filter((issue) => inScope.has(issue.id)),
          showArchived,
        );
        const scopeVisibleIds = new Set(scopedBeforeKind.map((issue) => issue.id));
        if (!showArchived) assertScopeVisible(scope, scopeVisibleIds);
        const scopedIssues = kindFilter
          ? scopedBeforeKind.filter((issue) => issue.kind === kindFilter)
          : scopedBeforeKind;
        const visibleIds = new Set(scopedIssues.map((issue) => issue.id));
        const scoped = {
          issues: scopedIssues,
          problems: full.problems.filter((problem) => visibleIds.has(problem.id)),
          derived: Object.fromEntries(
            Object.entries(full.derived).filter(([issueId]) => visibleIds.has(issueId)),
          ),
        };
        console.log(JSON.stringify(scoped, null, 2));
      }),
    );

  program
    .command("tree")
    .description(
      "print an indented Project outline (Efforts, their work roots, and each root's Stories with Task subtrees and derived chips)",
    )
    .argument(
      "[id]",
      "scope by id (project/effort/root/story subtree; task refused; omit for all projects)",
    )
    .option("--show-archived", "include archived Effort / work root / Story / Task issues")
    .action((id, opts) =>
      run(() => {
        const { issues: allIssues, derived } = list();
        // Resolve scope against the full graph so archived ids remain addressable,
        // then render only the visible subset (unless --show-archived).
        const scope = resolveBoardScope(id, allIssues, "tree");
        const showArchived = Boolean(opts.showArchived);
        const issues = outlineIssues(allIssues, showArchived);
        const visibleIds = new Set(issues.map((issue) => issue.id));
        if (!showArchived) assertScopeVisible(scope, visibleIds);
        const visibleDerived = Object.fromEntries(
          Object.entries(derived).filter(([issueId]) => visibleIds.has(issueId)),
        );
        const ctx = buildTreeContext(issues, visibleDerived);
        const lines = renderTreeScope(scope, issues, ctx, showArchived);
        if (lines.length === 0) {
          console.log("no projects");
          return;
        }
        console.log(lines.join("\n"));
      }),
    );

  for (const verb of DELETED_FIELD_VERBS) {
    if (program.commands.some((cmd) => cmd.name() === verb)) {
      throw new Error(`deleted field verb "${verb}" must not be registered`);
    }
  }

  return program;
}

function overlayEnv(
  overlay: Record<string, string | undefined> | undefined,
): () => void {
  if (!overlay) return () => {};
  const keys = Object.keys(overlay);
  const saved = new Map<string, string | undefined>();
  for (const key of keys) {
    saved.set(key, process.env[key]);
    const value = overlay[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const key of keys) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function captureStdio(): {
  output: () => { stdout: string; stderr: string };
  restore: () => void;
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const writeOut = process.stdout.write;
  const writeErr = process.stderr.write;
  const log = console.log;
  const info = console.info;
  const warn = console.warn;
  const error = console.error;
  const hookWrite = (chunks: string[]): NodeJS.WriteStream["write"] =>
    ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
      chunks.push(
        typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString(),
      );
      const done =
        typeof encoding === "function"
          ? encoding
          : typeof cb === "function"
            ? cb
            : undefined;
      if (done) done();
      return true;
    }) as NodeJS.WriteStream["write"];
  const hookConsole =
    (chunks: string[]) =>
    (...args: unknown[]) => {
      chunks.push(`${format(...args)}\n`);
    };
  process.stdout.write = hookWrite(stdout);
  process.stderr.write = hookWrite(stderr);
  console.log = hookConsole(stdout);
  console.info = hookConsole(stdout);
  console.warn = hookConsole(stderr);
  console.error = hookConsole(stderr);
  return {
    output: () => ({ stdout: stdout.join(""), stderr: stderr.join("") }),
    restore: () => {
      process.stdout.write = writeOut;
      process.stderr.write = writeErr;
      console.log = log;
      console.info = info;
      console.warn = warn;
      console.error = error;
    },
  };
}

/** Invoke the issue CLI in-process. */
export async function runIssueCli(
  args: string[],
  opts?: { env?: Record<string, string | undefined>; stdin?: string },
): Promise<{ stdout: string; stderr: string; status: number }> {
  const restoreEnv = overlayEnv(opts?.env);
  refreshStorePathsFromEnv();
  const restoreStdin = bindCliStdin(opts?.stdin);
  const stdio = captureStdio();
  let status = 0;
  try {
    await refreshCatalogIfStale();
    const run: Run = async (action) => {
      try {
        const result = await action();
        if (result && typeof result === "object" && "id" in result) {
          console.log((result as { id: string }).id);
        }
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        status = 1;
      }
    };
    try {
      await createIssueProgram(run).parseAsync(args, { from: "user" });
    } catch (err) {
      if (err instanceof CommanderError) {
        status = err.exitCode;
      } else {
        console.error(err instanceof Error ? err.message : String(err));
        status = 1;
      }
    }
    return { ...stdio.output(), status };
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return { ...stdio.output(), status: 1 };
  } finally {
    stdio.restore();
    restoreStdin();
    restoreEnv();
    refreshStorePathsFromEnv();
  }
}
