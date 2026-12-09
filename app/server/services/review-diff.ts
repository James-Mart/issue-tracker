import { cachedPromise } from "@/lib/cached-promise";
import type { DiffLineRange } from "@/features/reviews/lib/review-github-post";
import type { Issue } from "../schemas.js";
import type {
  ReviewCommitSummary,
  ReviewCommits,
  ReviewDiff,
  ReviewDiffFile,
  ReviewDiffStatus,
  ReviewIssue,
} from "../schemas/review.js";
import {
  maxPatchBytes,
  parseShortstat,
  listCommitsInRange,
  pullRequestRange,
  pullRequestRemoteBase,
  prepareStoryChange,
  requireMergeBase,
  runGitOrCommitUnreachable,
  storyCommitsEtag,
  storyTipSha,
  type StoryChangePreparation,
} from "./change.js";
import { IssueError } from "./errors.js";
import { gitFacts, RequestGitFacts } from "./git-facts.js";
import { readAll, readSnapshot } from "./issues.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import {
  resolveMergeBaseRef,
  type ResolveMergeBaseRefOptions,
} from "./resolve-merge-base-ref.js";
import { readReviewView, requireStoryInProject } from "./reviews.js";
import {
  deriveStoryUnpushedCommitShas,
  storyRemoteRefsFingerprint,
} from "./unpushed-commits.js";

const COMMIT_LOG_FORMAT = "%H%x00%an%x00%aI%x00%s";

type Story = Extract<Issue, { kind: "story" }>;
type ParsedCommitSummary = Omit<ReviewCommitSummary, "unpushed">;

type RawFile = {
  path: string;
  oldPath?: string;
  status: ReviewDiffStatus;
  blobSha: string;
};

type Numstat = {
  additions: number;
  deletions: number;
};

async function loadPrepared(
  projectId: string,
  storyId: string,
  issues: Issue[],
  opts?: ResolveMergeBaseRefOptions,
): Promise<{
  storyId: string;
  story: Story;
  workspace: string;
  prepared: StoryChangePreparation;
}> {
  const story = requireStoryInProject(projectId, storyId, issues);
  const workspace = requireProjectWorkspace(projectId);
  const prepared = await prepareStoryChange(storyId, workspace, issues, opts);
  return { storyId, story, workspace, prepared };
}

type LoadedPrChange = {
  kind: "pr";
  workspace: string;
  baseRef: string;
  headSha: string;
  shas: string[];
};

type LoadedChange =
  | ({ kind: "story" } & {
      storyId: string;
      story: Story;
      workspace: string;
      prepared: StoryChangePreparation;
    })
  | LoadedPrChange;

async function loadSpan(
  projectId: string,
  reviewId: string,
  issues: Issue[],
  opts?: ResolveMergeBaseRefOptions,
): Promise<LoadedChange> {
  const review = readReviewView(projectId, reviewId, issues);
  if (review.story) {
    return { kind: "story", ...(await loadPrepared(projectId, review.story, issues, opts)) };
  }
  if (!review.pr) {
    throw new IssueError("validation", `review "${reviewId}" has no source`);
  }
  const workspace = requireProjectWorkspace(projectId);
  const shas = await listCommitsInRange(workspace, pullRequestRange(review.pr));
  return {
    kind: "pr",
    workspace,
    baseRef: review.pr.baseRef,
    headSha: review.pr.headSha,
    shas,
  };
}

function nulRecords(text: string): string[] {
  if (text.length === 0) return [];
  const records = text.split("\0");
  if (records[records.length - 1] === "") records.pop();
  return records;
}

function statusOf(token: string): ReviewDiffStatus {
  if (token === "A") return "added";
  if (token === "M") return "modified";
  if (token === "D") return "deleted";
  if (token === "T") return "typechange";
  if (token.startsWith("R")) return "renamed";
  if (token.startsWith("C")) return "copied";
  throw new IssueError("git-failed", `unexpected diff status "${token}"`);
}

function isRenameOrCopy(token: string): boolean {
  return token.startsWith("R") || token.startsWith("C");
}

function parseRaw(text: string): RawFile[] {
  const records = nulRecords(text);
  const files: RawFile[] = [];
  let index = 0;
  while (index < records.length) {
    const meta = records[index++];
    const fields = meta.split(" ");
    const newSha = fields[3];
    const status = fields[4];
    if (!newSha || !status) {
      throw new IssueError("git-failed", `unexpected raw diff record "${meta}"`);
    }
    const firstPath = records[index++];
    if (firstPath === undefined) {
      throw new IssueError("git-failed", "raw diff ended before a path");
    }
    let path = firstPath;
    let oldPath: string | undefined;
    if (isRenameOrCopy(status)) {
      const dest = records[index++];
      if (dest === undefined) {
        throw new IssueError(
          "git-failed",
          "raw diff rename ended before the new path",
        );
      }
      oldPath = firstPath;
      path = dest;
    }
    files.push({
      path,
      ...(oldPath ? { oldPath } : {}),
      status: statusOf(status),
      // git diff --raw prints an all-zero sha when the path has no post-image blob.
      blobSha: /^0+$/.test(newSha) ? "" : newSha,
    });
  }
  return files;
}

function countField(raw: string): number {
  // git numstat prints "-" for a binary file.
  if (raw === "-") return 0;
  if (!/^\d+$/.test(raw)) {
    throw new IssueError("git-failed", `unexpected numstat count "${raw}"`);
  }
  return Number(raw);
}

function parseNumstat(text: string): Numstat[] {
  const records = nulRecords(text);
  const stats: Numstat[] = [];
  let index = 0;
  while (index < records.length) {
    const head = records[index++];
    const fields = head.split("\t");
    if (fields.length !== 3) {
      throw new IssueError("git-failed", `unexpected numstat record "${head}"`);
    }
    const pathField = fields[2]!;
    if (pathField === "") {
      if (records[index] === undefined || records[index + 1] === undefined) {
        throw new IssueError("git-failed", "numstat rename ended before both paths");
      }
      index += 2;
    }
    stats.push({
      additions: countField(fields[0]!),
      deletions: countField(fields[1]!),
    });
  }
  return stats;
}

const rawDiffByWorkspace = new Map<string, Map<string, Promise<RawFile[]>>>();

function rawDiffCache(workspace: string): Map<string, Promise<RawFile[]>> {
  const existing = rawDiffByWorkspace.get(workspace);
  if (existing) return existing;
  const created = new Map<string, Promise<RawFile[]>>();
  rawDiffByWorkspace.set(workspace, created);
  return created;
}

function splitDiffRange(range: string): { left: string; right: string; triple: boolean } {
  const tripleAt = range.indexOf("...");
  if (tripleAt !== -1) {
    return {
      left: range.slice(0, tripleAt),
      right: range.slice(tripleAt + 3),
      triple: true,
    };
  }
  const dotsAt = range.indexOf("..");
  return {
    left: range.slice(0, dotsAt),
    right: range.slice(dotsAt + 2),
    triple: false,
  };
}

/**
 * Two-dot ends are already commit ids (`parentRange`). Three-dot's left side
 * is a branch name, so the base is its merge base with the tip.
 */
async function resolveDiffEnds(
  workspace: string,
  range: string,
): Promise<{ base: string; tip: string }> {
  const { left, right, triple } = splitDiffRange(range);
  if (!triple) return { base: left, tip: right };
  const base = (
    await runGitOrCommitUnreachable(["merge-base", left, right], workspace)
  ).trim();
  return { base, tip: right };
}

/** One `git diff --raw` per workspace and `(baseSha, tipSha)`. */
async function readParsedRawForEnds(
  workspace: string,
  base: string,
  tip: string,
): Promise<RawFile[]> {
  return cachedPromise(rawDiffCache(workspace), `${base}\0${tip}`, async () => {
    const rawText = await runGitOrCommitUnreachable(
      ["diff", "--raw", "--abbrev=40", "-z", `${base}..${tip}`],
      workspace,
    );
    return parseRaw(rawText);
  });
}

async function readParsedRaw(workspace: string, range: string): Promise<RawFile[]> {
  const { base, tip } = await resolveDiffEnds(workspace, range);
  return readParsedRawForEnds(workspace, base, tip);
}

/** @internal Drop cached raw diffs so tests do not share commits across cases. */
export function clearRawDiffCacheForTests(): void {
  rawDiffByWorkspace.clear();
}

function listDiffFiles(raw: RawFile[], numstatText: string): Array<RawFile & Numstat> {
  const stats = parseNumstat(numstatText);
  if (raw.length !== stats.length) {
    throw new IssueError(
      "git-failed",
      `diff metadata mismatch: ${raw.length} names, ${stats.length} stats`,
    );
  }
  return raw.map((file, index) => ({
    ...file,
    additions: stats[index]!.additions,
    deletions: stats[index]!.deletions,
  }));
}

function patchSections(patch: string): string[] {
  if (patch.length === 0) return [];
  return patch.split(/^(?=diff --git )/m).filter((section) => section.length > 0);
}

function applyPatchCeiling(
  files: Array<RawFile & Numstat>,
  patch: string,
): { files: ReviewDiffFile[]; patch: string } {
  if (files.length === 0) {
    return { files: [], patch: "" };
  }
  const sections = patchSections(patch);
  if (sections.length !== files.length) {
    throw new IssueError(
      "git-failed",
      `diff metadata mismatch: ${files.length} files, ${sections.length} patch sections`,
    );
  }
  const ceiling = maxPatchBytes();
  const tooLarge = sections.map(
    (section) => Buffer.byteLength(section, "utf8") > ceiling,
  );
  const kept = tooLarge.some(Boolean)
    ? sections.filter((_, index) => !tooLarge[index]).join("")
    : patch;
  return {
    files: files.map((file, index) => ({
      path: file.path,
      ...(file.oldPath ? { oldPath: file.oldPath } : {}),
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      blobSha: file.blobSha,
      tooLarge: tooLarge[index]!,
    })),
    patch: kept,
  };
}

async function readRangeDiff(
  workspace: string,
  range: string,
  scope: string,
): Promise<ReviewDiff> {
  const { base, tip } = await resolveDiffEnds(workspace, range);
  const normalized = `${base}..${tip}`;
  const [raw, numstatText, patch] = await Promise.all([
    readParsedRawForEnds(workspace, base, tip),
    runGitOrCommitUnreachable(["diff", "--numstat", "-z", normalized], workspace),
    runGitOrCommitUnreachable(["diff", normalized], workspace),
  ]);
  const applied = applyPatchCeiling(listDiffFiles(raw, numstatText), patch);
  return { scope, files: applied.files, patch: applied.patch };
}

function skipBlankLines(lines: string[], index: number): number {
  while (index < lines.length && lines[index] === "") index++;
  return index;
}

function parseCommitLog(text: string): ParsedCommitSummary[] {
  const commits: ParsedCommitSummary[] = [];
  const lines = text.split("\n");
  let index = 0;
  while (index < lines.length) {
    index = skipBlankLines(lines, index);
    if (index >= lines.length) break;

    const meta = lines[index]!;
    index++;
    const parts = meta.split("\0");
    if (parts.length !== 4 || !parts[0] || !parts[1] || !parts[2]) {
      throw new IssueError("git-failed", `unexpected commit log record "${meta}"`);
    }

    index = skipBlankLines(lines, index);
    // Empty commits omit the shortstat line; zeros match `git diff --shortstat sha^..sha`.
    let stats = parseShortstat("");
    if (index < lines.length && /^\s+\d/.test(lines[index]!)) {
      stats = parseShortstat(lines[index]!);
      index++;
    }

    commits.push({
      sha: parts[0],
      author: parts[1],
      authoredAt: parts[2],
      subject: parts[3]!,
      files: stats.filesChanged,
      additions: stats.insertions,
      deletions: stats.deletions,
    });
  }
  return commits;
}

async function readCommitSummariesFromLog(
  workspace: string,
  shas: string[],
): Promise<ParsedCommitSummary[]> {
  const text = await runGitOrCommitUnreachable(
    [
      "log",
      "--no-walk=unsorted",
      `--format=${COMMIT_LOG_FORMAT}`,
      "--shortstat",
      ...shas,
    ],
    workspace,
  );
  const commits = parseCommitLog(text);
  if (commits.length !== shas.length) {
    throw new IssueError(
      "git-failed",
      `commit log mismatch: expected ${shas.length} commits, got ${commits.length}`,
    );
  }
  return commits;
}

export function refuseForeignSha(scope: string, source = "story"): never {
  throw new IssueError(
    "validation",
    `sha "${scope}" is not one of this ${source}'s commits`,
  );
}

function toReviewCommitSummaries(
  parsed: readonly ParsedCommitSummary[],
  unpushedShas?: ReadonlySet<string>,
): ReviewCommitSummary[] {
  return parsed.map((commit) => ({
    ...commit,
    unpushed: unpushedShas ? unpushedShas.has(commit.sha) : false,
  }));
}

async function prReviewCommits(loaded: LoadedPrChange): Promise<ReviewCommits> {
  const parsed =
    loaded.shas.length === 0
      ? []
      : await readCommitSummariesFromLog(loaded.workspace, loaded.shas);
  return {
    mergeBase: loaded.baseRef,
    mergeBaseRef: pullRequestRemoteBase(loaded.baseRef),
    tip: loaded.headSha,
    commits: toReviewCommitSummaries(parsed),
  };
}

async function prReviewDiff(loaded: LoadedPrChange, scope: string): Promise<ReviewDiff> {
  if (loaded.shas.length === 0) {
    if (scope !== "all") refuseForeignSha(scope, "review");
    return { scope: "all", files: [], patch: "" };
  }
  if (scope !== "all" && !loaded.shas.includes(scope)) refuseForeignSha(scope, "review");
  const range =
    scope === "all"
      ? pullRequestRange(loaded)
      : await parentRange(scope, loaded.workspace);
  return readRangeDiff(loaded.workspace, range, scope);
}

async function reviewCommitsFor(
  loaded: LoadedChange,
  issues: Issue[],
): Promise<ReviewCommits> {
  if (loaded.kind === "pr") return prReviewCommits(loaded);
  const prepared = requireMergeBase(loaded.storyId, loaded.prepared);
  if (prepared.state === "empty") {
    const mergeBaseRef = await resolveMergeBaseRef(
      loaded.workspace,
      prepared.mergeBase,
      { fetch: false },
    );
    return {
      mergeBase: prepared.mergeBase,
      mergeBaseRef,
      tip: "",
      commits: [],
    };
  }
  const parsed = await readCommitSummariesFromLog(loaded.workspace, prepared.shas);
  const unpushedShas = await deriveStoryUnpushedCommitShas(
    loaded.story,
    issues,
    prepared.shas,
    {
      workspace: loaded.workspace,
      mergeBase: prepared.mergeBase,
      requestFacts: new RequestGitFacts(gitFacts),
    },
  );
  return {
    mergeBase: prepared.mergeBase,
    mergeBaseRef: prepared.mergeBaseRef,
    tip: prepared.tip,
    commits: toReviewCommitSummaries(parsed, unpushedShas),
  };
}

async function reviewDiffFor(loaded: LoadedChange, scope: string): Promise<ReviewDiff> {
  if (loaded.kind === "pr") return prReviewDiff(loaded, scope);
  const prepared = requireMergeBase(loaded.storyId, loaded.prepared);
  if (prepared.state === "empty") {
    if (scope !== "all") refuseForeignSha(scope);
    return { scope: "all", files: [], patch: "" };
  }
  if (scope !== "all" && !prepared.shas.includes(scope)) {
    refuseForeignSha(scope);
  }
  const range =
    scope === "all" ? prepared.range : await parentRange(scope, loaded.workspace);
  return readRangeDiff(loaded.workspace, range, scope);
}

/**
 * ETag for the commits poll. Resolves the story tip, snapshot version, and
 * local remote-ref state only — does not fetch or prepare the story change.
 */
export async function storyReviewCommitsEtag(
  projectId: string,
  storyId: string,
): Promise<string> {
  const snapshot = readSnapshot();
  const issues = snapshot.issues as Issue[];
  const story = requireStoryInProject(projectId, storyId, issues);
  const remoteRefsState = await storyRemoteRefsFingerprint(story, issues, {
    requestFacts: new RequestGitFacts(gitFacts),
  });
  return storyCommitsEtag(
    snapshot.version,
    storyTipSha(storyId, issues),
    remoteRefsState,
  );
}

/** Story commits. Resolves local git refs only (never runs `git fetch`) and does not read or create a review. */
export async function readStoryReviewCommits(
  projectId: string,
  storyId: string,
): Promise<ReviewCommits> {
  const { issues } = readAll();
  return reviewCommitsFor(
    {
      kind: "story",
      ...(await loadPrepared(projectId, storyId, issues, { fetch: false })),
    },
    issues,
  );
}

export async function readReviewCommits(
  projectId: string,
  reviewId: string,
): Promise<ReviewCommits> {
  const { issues } = readAll();
  return reviewCommitsFor(
    await loadSpan(projectId, reviewId, issues, { fetch: false }),
    issues,
  );
}

/** Story diff at `scope` (`all` or one commit sha). Does not read or create a review. */
export async function readStoryReviewDiff(
  projectId: string,
  storyId: string,
  scope: string,
): Promise<ReviewDiff> {
  return reviewDiffFor(
    {
      kind: "story",
      ...(await loadPrepared(projectId, storyId, readAll().issues)),
    },
    scope,
  );
}

export async function readReviewDiff(
  projectId: string,
  reviewId: string,
  scope: string,
): Promise<ReviewDiff> {
  return reviewDiffFor(await loadSpan(projectId, reviewId, readAll().issues), scope);
}

async function parentRange(sha: string, workspace: string): Promise<string> {
  const parent = (
    await runGitOrCommitUnreachable(["rev-parse", `${sha}^`], workspace)
  ).trim();
  return `${parent}..${sha}`;
}

export type DiffBlob = {
  path: string;
  blobSha: string;
};

/** Post-image path and blob for each file in a diff range. */
export async function readDiffBlobs(workspace: string, range: string): Promise<DiffBlob[]> {
  const raw = await readParsedRaw(workspace, range);
  return raw.map((file) => ({ path: file.path, blobSha: file.blobSha }));
}

export type ReviewChangeSpan =
  | { state: "empty" }
  | {
      state: "ready";
      workspace: string;
      allRange: string;
      commits: Array<{ sha: string; range: string }>;
    };

async function readySpan(
  workspace: string,
  shas: string[],
  allRange: string,
): Promise<ReviewChangeSpan> {
  const commits = await Promise.all(
    shas.map(async (sha) => ({
      sha,
      range: await parentRange(sha, workspace),
    })),
  );
  return { state: "ready", workspace, allRange, commits };
}

function reviewSpanFromLoaded(
  loaded: LoadedChange,
): { workspace: string; shas: string[]; allRange: string } | null {
  if (loaded.kind === "pr") {
    if (loaded.shas.length === 0) return null;
    return {
      workspace: loaded.workspace,
      shas: loaded.shas,
      allRange: pullRequestRange(loaded),
    };
  }
  const prepared = requireMergeBase(loaded.storyId, loaded.prepared);
  if (prepared.state === "empty") return null;
  return { workspace: loaded.workspace, shas: prepared.shas, allRange: prepared.range };
}

/** Whole-review range and each commit's parent range. */
export async function loadReviewChangeSpan(
  projectId: string,
  reviewId: string,
  issues?: Issue[],
): Promise<ReviewChangeSpan> {
  const loaded = await loadSpan(projectId, reviewId, issues ?? readAll().issues);
  const span = reviewSpanFromLoaded(loaded);
  if (!span) return { state: "empty" };
  return readySpan(span.workspace, span.shas, span.allRange);
}

export type ReviewDiffFileHunks = {
  /** Post-image path; GitHub names a file by it on both sides. */
  path: string;
  hunks: DiffLineRange[];
};

function hunkRanges(patch: string, side: "old" | "new"): DiffLineRange[] {
  const ranges: DiffLineRange[] = [];
  for (const match of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(side === "old" ? match[1] : match[3]);
    const count = Number((side === "old" ? match[2] : match[4]) ?? "1");
    if (count > 0) ranges.push({ start, end: start + count - 1 });
  }
  return ranges;
}

/**
 * Hunks on `side` of one file in the diff from the review's base to
 * `commitSha`, the diff GitHub places a review comment at that commit in.
 * Null when that diff does not touch `path`. Without `side`, `path` may name
 * either end of a rename.
 */
export async function readReviewDiffFileHunks(
  projectId: string,
  reviewId: string,
  commitSha: string,
  path: string,
  side?: "old" | "new",
): Promise<ReviewDiffFileHunks | null> {
  const span = reviewSpanFromLoaded(
    await loadSpan(projectId, reviewId, readAll().issues, { fetch: false }),
  );
  if (!span || !span.shas.includes(commitSha)) refuseForeignSha(commitSha, "review");
  const { base } = await resolveDiffEnds(span.workspace, span.allRange);
  const files = await readParsedRawForEnds(span.workspace, base, commitSha);
  const file = files.find((candidate) => {
    const oldPath = candidate.oldPath ?? candidate.path;
    if (side === "old") return oldPath === path;
    if (side === "new") return candidate.path === path;
    return candidate.path === path || oldPath === path;
  });
  if (!file) return null;
  const paths = [...new Set([file.oldPath ?? file.path, file.path])];
  const patch = await runGitOrCommitUnreachable(
    ["diff", `${base}..${commitSha}`, "--", ...paths],
    span.workspace,
  );
  return { path: file.path, hunks: hunkRanges(patch, side ?? "new") };
}

/** Unresolvable spans stay on this line so `view` still exits 0. Uses local refs only (`fetch: false`). */
export async function formatReviewDiffRange(
  review: ReviewIssue,
  issues: Issue[],
): Promise<string> {
  try {
    const loaded = await loadSpan(review.partOf, review.id, issues, {
      fetch: false,
    });
    const span = reviewSpanFromLoaded(loaded);
    return span === null ? "diffRange: none" : `diffRange: ${span.allRange}`;
  } catch (err) {
    if (!(err instanceof IssueError)) throw err;
    return `diffRange: unresolved — ${err.message}`;
  }
}
