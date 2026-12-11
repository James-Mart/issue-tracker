import { existsSync, readFileSync } from "fs";
import { basename, join } from "path";
import type { Command } from "commander";
import { issuesDir } from "./server/config.js";
import {
  hasAttention,
  hasPartOf,
  isWorkRootKind,
  kindHas,
  KIND_LABEL,
} from "./server/kind.js";
import { questionKindFields } from "./server/question-kind.js";
import {
  convertedQuestionText,
  isLineAnchor,
  type Comment,
  type CommentInput,
  type CommentMessage,
  type CommitSyncCheck,
  type Issue,
  type IssueKind,
  type ThreadView,
} from "./server/schemas.js";
import { formatThreadsForView } from "./server/services/thread-state.js";
import { CHIP_UNSET } from "./server/services/merge-base.js";
import { deriveIssueField, deriveStoryMergeBase } from "./server/services/derive.js";
import {
  appendComment,
  read,
  readDescription,
  readSnapshot,
  remove,
  type IssueSnapshot,
} from "./server/services/issues.js";
import { printDeletionResult } from "./cli-deletion-result.js";
import { reviewStatus } from "./server/services/review-lifecycle.js";
import {
  attachmentPath,
  listAttachments,
  postAttachment,
  removeAttachment,
} from "./server/services/attachments.js";
import {
  attachValidation,
  formatValidationSection,
  listValidationCaptures,
} from "./server/services/validation-captures.js";
import { formatAttachmentsSection } from "./server/services/summary.js";
import { formatInspirationAppsLine } from "./server/services/inspiration-apps.js";
import { formatPersonasLine } from "./server/services/personas.js";
import { formatRuntimeLine } from "./server/services/runtime.js";
import { formatSupportingDocsLine } from "./server/services/supporting-docs.js";
import { coerceEnum, coercePositiveInt } from "./cli-coerce.js";
import { printEffortField, printEffortView } from "./cli-effort.js";
import {
  assertKind,
  bareGetValue,
  readIssueFromSnapshot,
  resolveIssueKind,
} from "./cli-kind.js";
import { isEffortDirectory } from "./server/services/effort-store.js";
import { taskHeadCommit } from "./server/services/commit-sha.js";
import type { PushStoryResult } from "./server/services/push-story.js";

type Run = (action: () => unknown) => Promise<void>;

type ViewOptions = {
  comments?: boolean;
};

function commentAuthor(message: Comment): string {
  const author = message.name ?? message.role;
  return message.type ? `${author} (${message.type})` : author;
}

function formatAnchorLocation(anchor: NonNullable<Comment["anchor"]>): string {
  const sha = anchor.commitSha.slice(0, 7);
  if (!isLineAnchor(anchor)) return `${anchor.path} ${sha}`;
  const linePart =
    anchor.startLine !== undefined
      ? `${anchor.startLine}-${anchor.line}`
      : String(anchor.line);
  return `${anchor.path}:${linePart} ${anchor.side} ${sha}`;
}

function formatCommentLine(message: CommentMessage, indent = ""): string {
  const author = commentAuthor(message);
  const session = message.newSession ? " (new session)" : "";
  const head = `${indent}${message.id} [${message.at}] ${author}${session}`;
  if (message.anchor) {
    const outdated = message.outdated ? " (outdated)" : "";
    return `${head} @ ${formatAnchorLocation(message.anchor)}${outdated}: ${message.body}`;
  }
  return `${head}: ${message.body}`;
}

function formatCommentsForView(
  messages: CommentMessage[],
  threads: ThreadView[],
): string[] {
  const rootIds = new Set(
    messages.filter((message) => !message.replyTo).map((message) => message.id),
  );
  const repliesByRoot = new Map<string, Comment[]>();
  for (const message of messages) {
    if (message.replyTo && rootIds.has(message.replyTo)) {
      const list = repliesByRoot.get(message.replyTo) ?? [];
      list.push(message);
      repliesByRoot.set(message.replyTo, list);
    }
  }

  const convertedByRoot = new Map<string, NonNullable<ThreadView["converted"]>>();
  for (const thread of threads) {
    if (thread.converted) convertedByRoot.set(thread.rootId, thread.converted);
  }

  const lines: string[] = [];
  for (const message of messages) {
    if (message.replyTo && rootIds.has(message.replyTo)) continue;
    lines.push(formatCommentLine(message));
    for (const reply of repliesByRoot.get(message.id) ?? []) {
      lines.push(formatCommentLine(reply, "  "));
    }
    const converted = convertedByRoot.get(message.id);
    if (converted) {
      lines.push(`  [${converted.at}] ${convertedQuestionText(converted.by)}`);
    }
  }
  return lines;
}

async function printViewComments(id: string, includeThreads: boolean): Promise<void> {
  const { enrichCommentsForRead } = await import(
    "./server/services/researcher-runs.js"
  );
  const { messages, threads, problems } = await enrichCommentsForRead(id);
  console.log();
  console.log("--- comments ---");
  if (messages.length === 0) console.log("(no messages)");
  for (const line of formatCommentsForView(messages, threads)) {
    console.log(line);
  }
  if (includeThreads) {
    console.log();
    console.log("--- threads ---");
    if (threads.length === 0) console.log("(no threads)");
    for (const line of formatThreadsForView(threads)) {
      console.log(line);
    }
  }
  // Malformed comment lines are surfaced as stderr warnings but deliberately
  // do not fail the command: like list()'s `problems`, they are data
  // warnings, not a failure of `view` itself, which still printed the
  // issue and every parseable message. Only thrown errors (e.g. unknown
  // id) set a nonzero exit code.
  for (const problem of problems) {
    console.error(`comment problem: ${problem.message}`);
  }
}

function labelIdsForView(issue: Issue): string[] {
  if (issue.kind === "project") {
    return (issue.labels ?? []).map((label) => label.id);
  }
  if (issue.kind === "story") return issue.labels ?? [];
  return [];
}

function formatCommitSyncCheckLines(check: CommitSyncCheck): string[] {
  const lines = [
    `commitSyncCheck.status: ${check.status}`,
    `commitSyncCheck.outline: ${check.outline}`,
  ];
  if (check.queuedAt !== undefined) {
    lines.push(`commitSyncCheck.queuedAt: ${check.queuedAt}`);
  }
  if (check.verdict !== undefined) {
    lines.push(`commitSyncCheck.verdict: ${check.verdict}`);
  }
  if (check.version !== undefined) {
    lines.push(`commitSyncCheck.version: ${check.version}`);
  }
  lines.push(`commitSyncCheck.commits: ${check.commits.join(", ")}`);
  if (check.recheckCommits !== undefined) {
    lines.push(`commitSyncCheck.recheckCommits: ${check.recheckCommits.join(", ")}`);
  }
  if (check.conversationId !== undefined) {
    lines.push(`commitSyncCheck.conversationId: ${check.conversationId}`);
  }
  if (check.reconcilerConversationId !== undefined) {
    lines.push(`commitSyncCheck.reconcilerConversationId: ${check.reconcilerConversationId}`);
  }
  if (check.descriptionUpdated) {
    lines.push("commitSyncCheck.descriptionUpdated: true");
  }
  if (check.failure !== undefined) {
    lines.push(
      `commitSyncCheck.failure: ${check.failure.phase} — ${check.failure.reason}`,
    );
  }
  return lines;
}

type SnapshotViewIssue = Extract<Issue, { kind: "story" | "task" | "review" }>;
type DirectViewIssue = Extract<Issue, { kind: "project" | "root" }>;

type ViewContext =
  | { mode: "direct"; detail: DirectViewIssue; description: string }
  | {
      mode: "snapshot";
      detail: SnapshotViewIssue;
      description: string;
      snapshot: IssueSnapshot;
    };

function isSnapshotViewIssue(issue: Issue): issue is SnapshotViewIssue {
  return (
    issue.kind === "story" || issue.kind === "task" || issue.kind === "review"
  );
}

function loadViewContext(id: string, expectedKind?: IssueKind): ViewContext {
  if (expectedKind === "project" || expectedKind === "root") {
    const loaded = assertKind(expectedKind, id);
    return { mode: "direct", detail: loaded, description: loaded.description };
  }
  if (!expectedKind && existsSync(join(issuesDir, id))) {
    const loaded = read(id);
    if (!isSnapshotViewIssue(loaded)) {
      return { mode: "direct", detail: loaded, description: loaded.description };
    }
    return {
      mode: "snapshot",
      detail: loaded,
      description: loaded.description,
      snapshot: readSnapshot(),
    };
  }
  const { issue, snapshot } = readIssueFromSnapshot(id, expectedKind);
  const description = readDescription(id);
  if (isSnapshotViewIssue(issue)) {
    return { mode: "snapshot", detail: issue, description, snapshot };
  }
  return { mode: "direct", detail: issue, description };
}

async function printIssueView(
  id: string,
  opts: ViewOptions = {},
  expectedKind?: IssueKind,
): Promise<void> {
  const ctx = loadViewContext(id, expectedKind);
  const { detail, description } = ctx;

  const lines = [
    `id: ${detail.id}`,
    `kind: ${detail.kind}`,
    `title: ${detail.title}`,
  ];
  if (detail.kind === "project") {
    lines.push(`mergePolicy: ${detail.mergePolicy}`);
    if (detail.workspace) {
      lines.push(`workspace: ${detail.workspace}`);
    }
    if (detail.setupCommand) {
      lines.push(`setupCommand: ${detail.setupCommand}`);
    }
    lines.push(`maxImplementingRuns: ${detail.maxImplementingRuns}`);
    if (detail.autonomous) lines.push(`autonomous: true`);
    if (detail.supportingDocs) {
      const line = formatSupportingDocsLine(detail.supportingDocs);
      if (line) lines.push(`supportingDocs: ${line}`);
    }
    if (detail.runtime) {
      const line = formatRuntimeLine(detail.runtime);
      if (line) lines.push(`runtime: ${line}`);
    }
    if (detail.inspirationApps && detail.inspirationApps.length > 0) {
      const line = formatInspirationAppsLine(detail.inspirationApps);
      if (line) lines.push(`inspirationApps: ${line}`);
    }
    if (detail.personas && detail.personas.length > 0) {
      const line = formatPersonasLine(detail.personas);
      if (line) lines.push(`personas: ${line}`);
    }
  }
  if (hasPartOf(detail)) lines.push(`partOf: ${detail.partOf}`);
  if (detail.kind === "root") lines.push(`effort: ${detail.effort}`);
  if (isWorkRootKind(detail)) {
    if (detail.workQueuedAt) lines.push(`workQueuedAt: ${detail.workQueuedAt}`);
    if (detail.workQueuePosition !== undefined) {
      lines.push(`workQueuePosition: ${detail.workQueuePosition}`);
    }
    if (detail.workParkedAt) lines.push(`workParkedAt: ${detail.workParkedAt}`);
    if (detail.workResumeNote) lines.push(`workResumeNote: ${detail.workResumeNote}`);
    if (detail.releasedAt) lines.push(`releasedAt: ${detail.releasedAt}`);
    if (detail.source) lines.push(`source: ${detail.source}`);
    if (detail.leftOut) lines.push(`leftOut: ${detail.leftOut}`);
  }
  if (
    ctx.mode === "snapshot" &&
    (ctx.detail.kind === "story" || ctx.detail.kind === "task") &&
    ctx.detail.coversOutlineVersion !== undefined
  ) {
    lines.push(`coversOutlineVersion: ${ctx.detail.coversOutlineVersion}`);
    if (deriveIssueField(ctx.snapshot, ctx.detail, "behind")) {
      lines.push("behind: true");
    }
  }
  const labelIds = labelIdsForView(detail);
  if (labelIds.length > 0) {
    lines.push(`labels: ${labelIds.join(", ")}`);
  }
  if (ctx.mode === "snapshot" && ctx.detail.kind === "story") {
    if (ctx.detail.stackedOn) lines.push(`stackedOn: ${ctx.detail.stackedOn}`);
    if (ctx.detail.copiedFrom) lines.push(`copiedFrom: ${ctx.detail.copiedFrom}`);
    const mergeBase = deriveStoryMergeBase(ctx.detail, ctx.snapshot.byId);
    lines.push(`mergeBase: ${mergeBase ?? CHIP_UNSET}`);
    if (ctx.detail.branchName) lines.push(`branchName: ${ctx.detail.branchName}`);
    if (ctx.detail.prUrl) lines.push(`prUrl: ${ctx.detail.prUrl}`);
    lines.push(`merged: ${ctx.detail.merged}`);
    if (ctx.detail.startRequestedAt) {
      lines.push(`startRequestedAt: ${ctx.detail.startRequestedAt}`);
    }
    if (ctx.detail.review) lines.push(`review: ${ctx.detail.review}`);
    if (ctx.detail.needsRebase) lines.push(`needsRebase: ${ctx.detail.needsRebase}`);
    if (deriveIssueField(ctx.snapshot, ctx.detail, "outlineCheckOpen")) {
      lines.push("outlineCheckOpen: true");
    }
    if (ctx.detail.commitSyncCheck) {
      lines.push(...formatCommitSyncCheckLines(ctx.detail.commitSyncCheck));
    }
  }
  if (ctx.mode === "snapshot" && ctx.detail.kind === "review") {
    if (ctx.detail.story) lines.push(`story: ${ctx.detail.story}`);
    lines.push(`status: ${reviewStatus(ctx.detail)}`);
    if (ctx.detail.pr) {
      lines.push(`prNumber: ${ctx.detail.pr.number}`);
      lines.push(`prUrl: ${ctx.detail.pr.url}`);
      lines.push(`prBaseRef: ${ctx.detail.pr.baseRef}`);
      lines.push(`prHeadRef: ${ctx.detail.pr.headRef}`);
      lines.push(`prHeadSha: ${ctx.detail.pr.headSha}`);
      lines.push(`prFork: ${ctx.detail.pr.fork}`);
    }
    const { formatReviewDiffRange } = await import(
      "./server/services/review-diff.js"
    );
    lines.push(await formatReviewDiffRange(ctx.detail, [...ctx.snapshot.issues]));
  }
  if (detail.kind === "task") {
    lines.push(`status: ${detail.status}`);
    const head = taskHeadCommit(detail);
    if (head) lines.push(`commitSha: ${head}`);
    if (detail.noDiff) lines.push(`noDiff: true`);
  }
  if (hasPartOf(detail)) {
    if (hasAttention(detail) && detail.needsAttention) {
      lines.push(`attention: ${detail.attentionReason ?? "(no reason)"}`);
    }
  }
  if (kindHas(detail.kind, "attachments")) {
    lines.push(...formatAttachmentsSection(id, listAttachments(id)));
  }
  if (kindHas(detail.kind, "validationCaptures")) {
    lines.push(...formatValidationSection(id, listValidationCaptures(id)));
  }
  console.log(lines.join("\n"));
  console.log();
  console.log(description || "(no description)");

  if (opts.comments) {
    await printViewComments(
      id,
      detail.kind === "story" || detail.kind === "review",
    );
  }
}


async function printAttach(
  id: string,
  file: string,
  replace?: boolean,
): Promise<void> {
  const bytes = readFileSync(file);
  const name = basename(file);
  const { meta, created } = await postAttachment(id, name, bytes, { replace });
  const verb = created ? "attached" : "replaced";
  console.log(
    `${verb} ${meta.name} (${meta.size} bytes) — ${attachmentPath(id, meta.name)}`,
  );
}

async function printValidationAttach(id: string, file: string): Promise<void> {
  const { name } = await attachValidation(id, basename(file), readFileSync(file));
  console.log(name);
}

async function printAttachFromArgs(
  id: string,
  file: string | undefined,
  opts: { replace?: boolean; validation?: string },
): Promise<void> {
  if (opts.validation) {
    if (file) {
      throw new Error(
        "pass the capture path to --validation, or pass <file> without --validation",
      );
    }
    await printValidationAttach(id, opts.validation);
    return;
  }
  if (!file) throw new Error("file is required");
  await printAttach(id, file, opts.replace);
}

function printAttachments(id: string): void {
  const attachments = listAttachments(id);
  if (attachments.length === 0) {
    console.log("(no attachments)");
    return;
  }
  for (const att of attachments) {
    console.log(`${att.name}\t${att.size}`);
  }
}

async function printDetach(id: string, name: string): Promise<void> {
  await removeAttachment(id, name);
  console.log(`detached ${name} from ${id}`);
}

function printPushStoryResult(result: PushStoryResult): void {
  console.log(`storyId: ${result.storyId}`);
  console.log(`branchName: ${result.branchName}`);
  console.log(`pushedCommitCount: ${result.pushedCommitCount}`);
}

function registerPushCommand(
  parent: Command,
  run: Run,
  kind?: IssueKind,
): void {
  parent
    .command("push")
    .argument("<id>", "story id")
    .description("push a Story's local branch to origin")
    .action((id: string) =>
      run(async () => {
        if (kind) assertKind(kind, id);
        const { pushStory } = await import("./server/services/push-story.js");
        printPushStoryResult(await pushStory(id));
      }),
    );
}

function registerMergeCommand(
  parent: Command,
  run: Run,
  kind?: IssueKind,
): void {
  parent
    .command("merge")
    .argument("<id>", "story id")
    .description("merge a Story's GitHub pull request (merge commit)")
    .option(
      "--auto",
      "enable auto-merge when checks are the only remaining requirement",
    )
    .option(
      "--match-head-commit <sha>",
      "merge only when the PR head matches this commit",
    )
    .action(
      (
        id: string,
        opts: { auto?: boolean; matchHeadCommit?: string },
      ) =>
        run(async () => {
          if (kind) assertKind(kind, id);
          const { mergeStory } = await import("./server/services/merge-story.js");
          await mergeStory(id, opts);
        }),
    );
}

type CommentCliOptions = {
  role: string;
  body?: string;
  name?: string;
  path?: string;
  side?: string;
  line?: string;
  startLine?: string;
  commit?: string;
  replyTo?: string;
  linkTask?: string;
  include?: string;
  kind?: string;
  edit?: string;
};

function anchorFlagsPresent(opts: CommentCliOptions): boolean {
  return (
    opts.path !== undefined ||
    opts.side !== undefined ||
    opts.line !== undefined ||
    opts.startLine !== undefined ||
    opts.commit !== undefined
  );
}

function commentInputFromCliOpts(opts: CommentCliOptions): CommentInput {
  const anyAnchor = anchorFlagsPresent(opts);

  if (opts.replyTo && anyAnchor) {
    throw new Error(
      "--reply-to cannot be combined with anchor flags (--path, --side, --line, --start-line, --commit)",
    );
  }

  if (!opts.body) {
    throw new Error("--body is required");
  }

  const kind = questionKindFields(
    opts.kind === "question" ? "question" : undefined,
  );
  const message = {
    role: opts.role,
    name: opts.name,
    body: opts.body,
    ...kind,
  };

  if (!anyAnchor) {
    if (opts.replyTo) {
      return {
        role: opts.role,
        name: opts.name,
        body: opts.body,
        replyTo: opts.replyTo,
      };
    }
    return message;
  }

  const lineFlags =
    opts.side !== undefined ||
    opts.line !== undefined ||
    opts.startLine !== undefined;
  if (!lineFlags) {
    if (!opts.path || !opts.commit) {
      throw new Error("a file anchor requires --path and --commit");
    }
    return {
      ...message,
      anchor: { path: opts.path, commitSha: opts.commit },
    };
  }

  if (!opts.path || !opts.side || !opts.line || !opts.commit) {
    throw new Error(
      "a line anchor requires --path, --side, --line, and --commit",
    );
  }
  return {
    ...message,
    anchor: {
      path: opts.path,
      side: coerceEnum(opts.side, "side", ["old", "new"]) as "old" | "new",
      line: coercePositiveInt(opts.line, "line"),
      commitSha: opts.commit,
      ...(opts.startLine !== undefined
        ? { startLine: coercePositiveInt(opts.startLine, "start-line") }
        : {}),
    },
  };
}

function applyCommentOptions(cmd: Command): Command {
  return cmd
    .option(
      "--path <path>",
      "repository-relative file path for a line or file anchor",
    )
    .option(
      "--side <old|new>",
      "which side of the diff the anchor points at",
    )
    .option("--line <n>", "anchored line (1-based) on that side")
    .option("--start-line <n>", "optional range start (1-based)")
    .option(
      "--commit <sha>",
      "full commit sha the anchor binds to (never inferred from the issue)",
    )
    .option(
      "--reply-to <commentId>",
      "post as a reply to that thread root (mutually exclusive with anchor flags)",
    )
    .option(
      "--link-task <taskId>",
      "record that a Task addresses that review thread; requires --reply-to",
    )
    .option(
      "--include <on|off>",
      "set whether that open review thread goes out with the next submission; requires --reply-to and posts no body; exclusive with --body, --link-task, and anchor flags",
    )
    .option(
      "--kind <question>",
      "start a question thread; new review thread root only",
    )
    .option(
      "--edit <commentId>",
      "replace that comment's body (exclusive with anchor, --reply-to, --kind, --link-task, and --include)",
    );
}

function assertNoAnchorForThreadAction(opts: CommentCliOptions, flag: string): void {
  if (anchorFlagsPresent(opts)) {
    throw new Error(
      `${flag} cannot be combined with anchor flags (--path, --side, --line, --start-line, --commit)`,
    );
  }
}

function cliAuthor(opts: CommentCliOptions): { role: string; name?: string } {
  return opts.name !== undefined
    ? { role: opts.role, name: opts.name }
    : { role: opts.role };
}

function assertQuestionKind(opts: CommentCliOptions): void {
  if (opts.kind === undefined) return;
  if (opts.kind !== "question") {
    throw new Error("--kind must be question");
  }
  if (opts.replyTo || opts.linkTask || opts.include !== undefined) {
    throw new Error("--kind question applies only to a new thread root");
  }
}

async function editCommentFromCli(
  id: string,
  commentId: string,
  opts: CommentCliOptions,
): Promise<Comment> {
  if (
    opts.replyTo !== undefined ||
    opts.kind !== undefined ||
    opts.linkTask !== undefined ||
    opts.include !== undefined ||
    anchorFlagsPresent(opts)
  ) {
    throw new Error(
      "--edit cannot be combined with anchor, --reply-to, --kind, --link-task, or --include",
    );
  }
  if (!opts.body) throw new Error("--body is required");
  const { editComment } = await import("./server/services/comment-edit.js");
  return editComment(id, commentId, { body: opts.body }, cliAuthor(opts));
}

function requireReplyToForThreadAction(
  opts: CommentCliOptions,
  flag: string,
): string {
  assertNoAnchorForThreadAction(opts, flag);
  if (!opts.replyTo) {
    throw new Error(`${flag} requires --reply-to`);
  }
  return opts.replyTo;
}

async function printComment(
  id: string,
  opts: CommentCliOptions,
): Promise<Comment | undefined> {
  if (opts.edit !== undefined) return editCommentFromCli(id, opts.edit, opts);
  assertQuestionKind(opts);
  if (opts.include !== undefined) {
    if (opts.body !== undefined) {
      throw new Error("--include cannot be combined with --body");
    }
    if (opts.linkTask !== undefined) {
      throw new Error("--include cannot be combined with --link-task");
    }
    const replyTo = requireReplyToForThreadAction(opts, "--include");
    const included = coerceEnum(opts.include, "include", ["on", "off"]);
    const { setThreadInclusion } = await import(
      "./server/services/thread-events.js"
    );
    await setThreadInclusion(id, replyTo, included === "on", cliAuthor(opts));
    return undefined;
  }
  if (opts.linkTask) {
    const replyTo = requireReplyToForThreadAction(opts, "--link-task");
    const { appendThreadEvent } = await import(
      "./server/services/thread-events.js"
    );
    const result = await appendThreadEvent(id, replyTo, {
      event: "linked",
      taskId: opts.linkTask,
      by: cliAuthor(opts),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
    });
    return result.reply;
  }
  return appendComment(id, commentInputFromCliOpts(opts));
}

function registerViewCommand(parent: Command, run: Run, kind: IssueKind): void {
  const view = parent
    .command("view")
    .argument("<id>", "issue id")
    .description(
      "print an issue's metadata and description (pass --comments for the comment log)",
    )
    .option("--comments", "also print the comment log");
  view.action((id: string, opts: ViewOptions) =>
    run(async () => {
      await printIssueView(id, opts, kind);
    }),
  );
}

function registerDeleteCommand(parent: Command, run: Run, kind: IssueKind): void {
  parent
    .command("delete")
    .argument("<id>", "issue id")
    .description(
      "delete an issue: cascades to contained children and splices stackedOn",
    )
    .action((id: string) =>
      run(async () => {
        assertKind(kind, id);
        printDeletionResult(await remove(id));
      }),
    );
}

function registerCommentCommand(parent: Command, run: Run, kind: IssueKind): void {
  applyCommentOptions(
    parent
      .command("comment")
      .argument("<id>", "issue id")
      .requiredOption("--role <role>", "message author role (e.g. agent, human)")
      .option("--body <text>", "message body (Markdown)")
      .option("--name <name>", "author display name"),
  ).action(
    (id: string, opts: CommentCliOptions) =>
      run(async () => {
        assertKind(kind, id);
        return printComment(id, opts);
      }),
  );
}

const ATTACH_DESCRIPTION =
  "attach a file; on basename collision keeps the existing file and stores under a unique name; prints the stored basename";

const VALIDATION_ATTACH_DESCRIPTION =
  "store the file in the item's validation folder and print the stored basename";

function registerAttachCommands(parent: Command, run: Run, kind: IssueKind): void {
  const validation = kindHas(kind, "validationCaptures");
  const attachCmd = parent
    .command("attach")
    .argument("<id>", "issue id")
    .argument(validation ? "[file]" : "<file>", "path to file to attach")
    .description(
      validation
        ? `${ATTACH_DESCRIPTION}; --validation <file> ${VALIDATION_ATTACH_DESCRIPTION}`
        : kind === "project"
          ? `${ATTACH_DESCRIPTION}; --replace overwrites an existing attachment at the file basename`
          : ATTACH_DESCRIPTION,
    );
  if (kind === "project") {
    attachCmd.option(
      "--replace",
      "overwrite the attachment whose name equals the file basename; fails when that attachment is missing",
    );
  }
  if (validation) {
    attachCmd.option("--validation <file>", VALIDATION_ATTACH_DESCRIPTION);
  }
  attachCmd.action(
    (id: string, file: string | undefined, opts: { replace?: boolean; validation?: string }) =>
      run(async () => {
        assertKind(kind, id);
        await printAttachFromArgs(id, file, opts);
      }),
  );

  parent
    .command("attachments")
    .argument("<id>", "issue id")
    .description("list attachment names and sizes")
    .action((id: string) =>
      run(() => {
        assertKind(kind, id);
        printAttachments(id);
      }),
    );

  parent
    .command("detach")
    .argument("<id>", "issue id")
    .argument("<name>", "attachment basename to remove")
    .action((id: string, name: string) =>
      run(async () => {
        assertKind(kind, id);
        await printDetach(id, name);
      }),
    );
}

export function registerKindOps(
  kindCmd: Command,
  kind: IssueKind,
  run: Run,
): void {
  registerViewCommand(kindCmd, run, kind);
  registerDeleteCommand(kindCmd, run, kind);
  if (kindHas(kind, "comment")) {
    registerCommentCommand(kindCmd, run, kind);
  }
  if (kindHas(kind, "attachments")) {
    registerAttachCommands(kindCmd, run, kind);
  }
  if (kind === "story") {
    registerPushCommand(kindCmd, run, kind);
    registerMergeCommand(kindCmd, run, kind);
  }
}

export function registerBareIdOps(program: Command, run: Run): void {
  program
    .command("view")
    .argument("<id>", "issue id")
    .description(
      "print an issue's metadata and description (pass --comments for the comment log)",
    )
    .option("--comments", "also print the comment log")
    .action((id: string, opts: ViewOptions) =>
      run(async () => {
        if (isEffortDirectory(id)) {
          printEffortView(id);
          if (opts.comments) await printViewComments(id, false);
          return;
        }
        await printIssueView(id, opts);
      }),
    );

  program
    .command("get")
    .argument("<id>", "issue id")
    .argument("<field>", "field name (camelCase)")
    .action((id: string, field: string) =>
      run(async () => {
        if (isEffortDirectory(id)) {
          await printEffortField(id, field);
          return;
        }
        const value = await bareGetValue(id, field);
        if (value === null) return;
        process.stdout.write(value.endsWith("\n") ? value : `${value}\n`);
      }),
    );

  applyCommentOptions(
    program
      .command("comment")
      .argument("<id>", "issue id")
      .requiredOption("--role <role>", "message author role (e.g. agent, human)")
      .option("--body <text>", "message body (Markdown)")
      .option("--name <name>", "author display name"),
  ).action(
    (id: string, opts: CommentCliOptions) =>
      run(async () => {
        if (isEffortDirectory(id)) return printComment(id, opts);
        const kind = resolveIssueKind(id);
        if (!kindHas(kind, "comment")) {
          throw new Error(
            `"${id}" is a ${KIND_LABEL[kind]}; projects have no comment log`,
          );
        }
        return printComment(id, opts);
      }),
  );

  program
    .command("attach")
    .argument("<id>", "issue id")
    .argument("[file]", "path to file to attach")
    .description(
      `${ATTACH_DESCRIPTION}; --validation <file> ${VALIDATION_ATTACH_DESCRIPTION}`,
    )
    .option("--validation <file>", VALIDATION_ATTACH_DESCRIPTION)
    .action(
      (id: string, file: string | undefined, opts: { validation?: string }) =>
        run(async () => {
          resolveIssueKind(id);
          await printAttachFromArgs(id, file, opts);
        }),
    );

  program
    .command("attachments")
    .argument("<id>", "issue id")
    .description("list attachment names and sizes")
    .action((id: string) =>
      run(() => {
        resolveIssueKind(id);
        printAttachments(id);
      }),
    );

  program
    .command("detach")
    .argument("<id>", "issue id")
    .argument("<name>", "attachment basename to remove")
    .action((id: string, name: string) =>
      run(async () => {
        resolveIssueKind(id);
        await printDetach(id, name);
      }),
    );

  program
    .command("release")
    .argument("<rootId>", "work root id")
    .description(
      "mark the work root's plan final from its Effort's settings: lower merge policy when code approval is required, and queue it when the execution gate starts it",
    )
    .action((rootId: string) =>
      run(async () => {
        const { releaseWorkRoot } = await import(
          "./server/services/release-work-root.js"
        );
        process.stdout.write(`${await releaseWorkRoot(rootId)}\n`);
      }),
    );

  registerPushCommand(program, run);
  registerMergeCommand(program, run);
}
