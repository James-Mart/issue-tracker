import { readFileSync } from "fs";
import { basename } from "path";
import type { Command } from "commander";
import { assigneeOf } from "./server/assignee.js";
import {
  articleForKind,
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
  type IssueDetail,
  type IssueKind,
  type ThreadView,
} from "./server/schemas.js";
import { editComment } from "./server/services/comment-edit.js";
import { enrichCommentsForRead } from "./server/services/researcher-runs.js";
import { formatThreadsForView } from "./server/services/thread-state.js";
import {
  appendThreadEvent,
  setThreadInclusion,
} from "./server/services/thread-events.js";
import { CHIP_UNSET } from "./server/services/merge-base.js";
import { outlineBodyForView } from "./server/services/outline-body.js";
import {
  appendComment,
  list,
  read,
  readAll,
  remove,
  update,
} from "./server/services/issues.js";
import { printDeletionResult } from "./cli-deletion-result.js";
import { refreshRecordedPrFacts } from "./server/services/pr-facts-read.js";
import { releaseWorkRoot } from "./server/services/release-work-root.js";
import { formatReviewDiffRange } from "./server/services/review-diff.js";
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
import { assertKind, kindGetValue, resolveIssueKind } from "./cli-kind.js";
import { isEffortDirectory } from "./server/services/effort-store.js";
import { parsePrUrl, runGh } from "./server/services/delivery.js";
import {
  assertGuestAllowsOutwardEffect,
  GUEST_REFUSED_MERGE,
} from "./server/services/guest-outward-effects.js";
import { requireProjectWorkspace } from "./server/services/project-workspace.js";
import { ancestorChain } from "./server/services/subtree.js";
import { taskHeadCommit } from "./server/services/commit-sha.js";

type Run = (action: () => unknown) => Promise<void>;

export type MergeStoryOptions = {
  auto?: boolean;
  matchHeadCommit?: string;
};

function mergeKindRefusal(kind: IssueKind, id: string): string {
  return `"${id}" is ${articleForKind(kind)} ${KIND_LABEL[kind]}; merge is only valid on a Story (issue merge <storyId>)`;
}

/** Merge a Story's GitHub PR via `gh pr merge --merge`. */
export async function mergeStory(
  id: string,
  opts: MergeStoryOptions = {},
): Promise<void> {
  assertGuestAllowsOutwardEffect(GUEST_REFUSED_MERGE);
  const detail = read(id);
  if (detail.kind !== "story") {
    throw new Error(mergeKindRefusal(detail.kind, id));
  }
  if (!detail.prUrl) {
    throw new Error(`story "${id}" has no prUrl`);
  }

  const { owner, repo, number } = parsePrUrl(detail.prUrl);
  const { issues } = readAll();
  const projectId = ancestorChain(id, issues)[0]!.id;
  const workspace = requireProjectWorkspace(projectId);

  const args = [
    "pr",
    "merge",
    String(number),
    "--merge",
    "-R",
    `${owner}/${repo}`,
  ];
  if (opts.auto) args.push("--auto");
  if (opts.matchHeadCommit) {
    args.push("--match-head-commit", opts.matchHeadCommit);
  }

  await runGh(args, workspace);
  await update(id, { merged: true });
  await refreshRecordedPrFacts(projectId);
}

type ViewOptions = {
  comments?: boolean;
  version?: string;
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

function labelIdsForView(detail: IssueDetail): string[] {
  if (detail.kind === "project") {
    return (detail.labels ?? []).map((label) => label.id);
  }
  if (detail.kind === "epic" || detail.kind === "idea" || detail.kind === "story") {
    return detail.labels ?? [];
  }
  return [];
}

async function printIssueView(id: string, opts: ViewOptions = {}): Promise<void> {
  const detail = read(id);
  let description = detail.description;
  let shownVersion: number | undefined;
  if (detail.kind === "outline") {
    const view = outlineBodyForView(
      detail.id,
      detail.bodyVersion,
      detail.description,
      opts.version,
    );
    description = view.body;
    shownVersion = view.shownVersion;
  }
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
  if (detail.kind === "outline" && shownVersion !== undefined) {
    lines.push(`version: ${shownVersion}`);
  }
  if (detail.kind === "epic" && detail.blockedBy.length > 0) {
    lines.push(`blockedBy: ${detail.blockedBy.join(", ")}`);
  }
  if (isWorkRootKind(detail)) {
    if (detail.workQueuedAt) lines.push(`workQueuedAt: ${detail.workQueuedAt}`);
    if (detail.workQueuePosition !== undefined) {
      lines.push(`workQueuePosition: ${detail.workQueuePosition}`);
    }
    if (detail.workParkedAt) lines.push(`workParkedAt: ${detail.workParkedAt}`);
    if (detail.workResumeNote) lines.push(`workResumeNote: ${detail.workResumeNote}`);
    if (detail.releasedAt) lines.push(`releasedAt: ${detail.releasedAt}`);
  }
  if (detail.kind === "epic" || detail.kind === "story" || detail.kind === "task") {
    if (detail.sourceIdea) lines.push(`sourceIdea: ${detail.sourceIdea}`);
    if (detail.sourceOutline) {
      lines.push(`sourceOutline: ${JSON.stringify(detail.sourceOutline)}`);
      if (list().derived[id]?.behind) lines.push("behind: true");
    }
  }
  const labelIds = labelIdsForView(detail);
  if (labelIds.length > 0) {
    lines.push(`labels: ${labelIds.join(", ")}`);
  }
  if (detail.kind === "story") {
    if (detail.stackedOn) lines.push(`stackedOn: ${detail.stackedOn}`);
    const mergeBase = list().derived[id]?.mergeBase;
    lines.push(`mergeBase: ${mergeBase ?? CHIP_UNSET}`);
    if (detail.branchName) lines.push(`branchName: ${detail.branchName}`);
    if (detail.prUrl) lines.push(`prUrl: ${detail.prUrl}`);
    lines.push(`merged: ${detail.merged}`);
    if (detail.review) lines.push(`review: ${detail.review}`);
    if (detail.needsRebase) lines.push(`needsRebase: ${detail.needsRebase}`);
  }
  if (detail.kind === "idea") {
    if (detail.stakeholder) lines.push(`stakeholder: ${detail.stakeholder}`);
    if (detail.mergeBase) lines.push(`mergeBase: ${detail.mergeBase}`);
    if (detail.planQueuedAt) lines.push(`planQueuedAt: ${detail.planQueuedAt}`);
  }
  if (detail.kind === "review") {
    if (detail.story) lines.push(`story: ${detail.story}`);
    lines.push(`status: ${reviewStatus(detail)}`);
    if (detail.pr) {
      lines.push(`prNumber: ${detail.pr.number}`);
      lines.push(`prUrl: ${detail.pr.url}`);
      lines.push(`prBaseRef: ${detail.pr.baseRef}`);
      lines.push(`prHeadRef: ${detail.pr.headRef}`);
      lines.push(`prHeadSha: ${detail.pr.headSha}`);
      lines.push(`prFork: ${detail.pr.fork}`);
    }
    lines.push(await formatReviewDiffRange(detail));
  }
  if (detail.kind === "task") {
    lines.push(`status: ${detail.status}`);
    const head = taskHeadCommit(detail);
    if (head) lines.push(`commitSha: ${head}`);
    if (detail.noDiff) lines.push(`noDiff: true`);
  }
  if (hasPartOf(detail)) {
    const assignee = assigneeOf(detail);
    if (assignee) lines.push(`assignee: ${assignee}`);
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

function registerMergeCommand(parent: Command, run: Run, kind: IssueKind): void {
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
          assertKind(kind, id);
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
  resolve?: boolean;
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
      "--resolve",
      "reply and resolve that review thread; requires --reply-to and --body",
    )
    .option(
      "--link-task <taskId>",
      "record that a Task addresses that review thread; requires --reply-to",
    )
    .option(
      "--include <on|off>",
      "set whether that open review thread goes out with the next submission; requires --reply-to and posts no body; exclusive with --body, --resolve, --link-task, and anchor flags",
    )
    .option(
      "--kind <question>",
      "start a question thread; new review thread root only",
    )
    .option(
      "--edit <commentId>",
      "replace that comment's body (exclusive with anchor, --reply-to, --kind, --resolve, --link-task, and --include)",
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
  if (opts.replyTo || opts.resolve || opts.linkTask || opts.include !== undefined) {
    throw new Error("--kind question applies only to a new thread root");
  }
}

function editCommentFromCli(
  id: string,
  commentId: string,
  opts: CommentCliOptions,
): Promise<Comment> {
  if (
    opts.replyTo !== undefined ||
    opts.kind !== undefined ||
    opts.resolve ||
    opts.linkTask !== undefined ||
    opts.include !== undefined ||
    anchorFlagsPresent(opts)
  ) {
    throw new Error(
      "--edit cannot be combined with anchor, --reply-to, --kind, --resolve, --link-task, or --include",
    );
  }
  if (!opts.body) throw new Error("--body is required");
  return editComment(id, commentId, { body: opts.body }, cliAuthor(opts));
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
    if (opts.resolve) {
      throw new Error("--include cannot be combined with --resolve");
    }
    if (opts.linkTask !== undefined) {
      throw new Error("--include cannot be combined with --link-task");
    }
    assertNoAnchorForThreadAction(opts, "--include");
    if (!opts.replyTo) {
      throw new Error("--include requires --reply-to");
    }
    const included = coerceEnum(opts.include, "include", ["on", "off"]);
    await setThreadInclusion(id, opts.replyTo, included === "on", cliAuthor(opts));
    return undefined;
  }
  if (opts.linkTask) {
    assertNoAnchorForThreadAction(opts, "--link-task");
    if (!opts.replyTo) {
      throw new Error("--link-task requires --reply-to");
    }
    const result = await appendThreadEvent(id, opts.replyTo, {
      event: "linked",
      taskId: opts.linkTask,
      by: cliAuthor(opts),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
    });
    return result.reply;
  }
  if (opts.resolve) {
    assertNoAnchorForThreadAction(opts, "--resolve");
    if (!opts.replyTo || !opts.body) {
      throw new Error("--resolve requires --reply-to and --body");
    }
    const { reply } = await appendThreadEvent(id, opts.replyTo, {
      event: "resolved",
      by: cliAuthor(opts),
      body: opts.body,
    });
    return reply;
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
  if (kind === "outline") {
    view.option("--version <n>", "print body version n instead of the latest");
  }
  view.action((id: string, opts: ViewOptions) =>
    run(async () => {
      assertKind(kind, id);
      await printIssueView(id, opts);
    }),
  );
}

function registerDeleteCommand(parent: Command, run: Run, kind: IssueKind): void {
  parent
    .command("delete")
    .argument("<id>", "issue id")
    .description(
      "delete an issue: cascades to contained children, splices stackedOn, drops blockedBy",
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
        resolveIssueKind(id);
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
          printEffortField(id, field);
          return;
        }
        const kind = resolveIssueKind(id);
        const value = await kindGetValue(kind, id, field);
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
            `"${id}" is ${articleForKind(kind)} ${KIND_LABEL[kind]}; projects have no comment log`,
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
    .argument("<rootId>", "Epic or project-level Story id")
    .description(
      "mark the root's plan final from its outline's settings: lower merge policy when code approval is required, and queue it when the execution gate starts it",
    )
    .action((rootId: string) =>
      run(async () => {
        process.stdout.write(`${await releaseWorkRoot(rootId)}\n`);
      }),
    );

  program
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
          const kind = resolveIssueKind(id);
          if (kind !== "story") {
            throw new Error(mergeKindRefusal(kind, id));
          }
          await mergeStory(id, opts);
        }),
    );
}
