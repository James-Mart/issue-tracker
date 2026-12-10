import { readFileSync, statSync, type BigIntStats } from "fs";
import { join } from "path";
import { issuesDir } from "../config.js";
import type { Issue, Problem } from "../schemas.js";
import {
  locateAllRecords,
  missingRecord,
  parseLocatedRecord,
  recordPath,
  type LocatedRecord,
  type ParsedIssue,
} from "./issues-file.js";
import { holdsIssuesStoreLock } from "./issues-store-lock.js";
import { ensurePullRequestMergePolicyRewritten } from "./merge-policy-pull-request.js";
import { storeChangeCount, watchedStoreDir } from "./store-changes.js";
import { splitCommentLog } from "./thread-state.js";
import { noteStoreSize, timePhase } from "./trace-meter.js";

// A parsed view of every issue record (top-level issue.json, and the root.json
// and issue.json files inside Efforts), shared across reads. Issues are frozen:
// a caller that mutates one would corrupt every later read in this process.
export interface IssueSnapshot {
  issues: readonly Issue[];
  byId: ReadonlyMap<string, Issue>;
  problems: readonly Problem[];
  // Malformed-comment problems for parsed issues. Refreshed when a comments.jsonl
  // changes; that refresh does not bump `version`.
  commentProblems: readonly Problem[];
  // Changes whenever any issue is added, removed, or rewritten with new content.
  version: number;
}

interface StatCache {
  statKey: string;
  mtimeMs: number;
  verifiedAtMs: number;
}

interface Entry extends StatCache {
  text: string;
  parsed: ParsedIssue;
}

interface CommentEntry extends StatCache {
  problems: readonly Problem[];
}

const ABSENT_STAT_KEY = "";

// Filesystem timestamps are coarse (kernel ticks on ext4, whole seconds on
// HFS+, two seconds on FAT), so a rewrite inside the same tick can leave every
// stat field unchanged. A file modified this close to when we last read it is
// re-read rather than trusted on stats alone.
const RACY_WINDOW_MS = 2000;

// A watcher can drop events (an inotify queue overflow is silent), so even an
// unchanged store is rescanned this often.
const TRUSTED_SNAPSHOT_MAX_AGE_MS = 10_000;

let cache:
  | {
      dir: string;
      records: LocatedRecord[];
      locationProblems: readonly Problem[];
      // Keyed by record path, so a record that moves is read afresh.
      entries: Map<string, Entry | undefined>;
      // Keyed by comments.jsonl path.
      comments: Map<string, CommentEntry>;
      snapshot: IssueSnapshot;
      changesAtScan: number;
      scannedAtMs: number;
    }
  | undefined;
let nextVersion = 1;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function fileStatKey(stats: BigIntStats): string {
  return `${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`;
}

function cachedIfUnchanged<T extends StatCache>(
  prior: T | undefined,
  statKey: string,
): T | undefined {
  if (
    prior &&
    prior.statKey === statKey &&
    prior.mtimeMs < prior.verifiedAtMs - RACY_WINDOW_MS
  ) {
    return prior;
  }
  return undefined;
}

function revalidate(
  record: LocatedRecord,
  stats: BigIntStats,
  prior: Entry | undefined,
  nowMs: number,
): Entry {
  const statKey = fileStatKey(stats);
  const cached = cachedIfUnchanged(prior, statKey);
  if (cached) return cached;
  const text = readFileSync(recordPath(record.location), "utf8");
  return {
    statKey,
    mtimeMs: Number(stats.mtimeMs),
    verifiedAtMs: nowMs,
    text,
    parsed: prior?.text === text ? prior.parsed : deepFreeze(parseLocatedRecord(record, text)),
  };
}

function sameProblems(a: readonly Problem[], b: readonly Problem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].message !== b[i].message) return false;
  }
  return true;
}

function sameRecords(a: readonly LocatedRecord[], b: readonly LocatedRecord[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || recordPath(a[i].location) !== recordPath(b[i].location)) {
      return false;
    }
  }
  return true;
}

function revalidateComments(
  id: string,
  path: string,
  stats: BigIntStats | undefined,
  prior: CommentEntry | undefined,
  nowMs: number,
): CommentEntry {
  if (!stats) {
    if (prior?.statKey === ABSENT_STAT_KEY) return prior;
    return {
      statKey: ABSENT_STAT_KEY,
      mtimeMs: 0,
      verifiedAtMs: nowMs,
      problems: Object.freeze([]),
    };
  }
  const statKey = fileStatKey(stats);
  const cached = cachedIfUnchanged(prior, statKey);
  if (cached) return cached;
  const fresh = splitCommentLog(id, readFileSync(path, "utf8")).problems;
  return {
    statKey,
    mtimeMs: Number(stats.mtimeMs),
    verifiedAtMs: nowMs,
    problems: prior && sameProblems(prior.problems, fresh) ? prior.problems : deepFreeze(fresh),
  };
}

function build(
  records: readonly LocatedRecord[],
  locationProblems: readonly Problem[],
  entries: Map<string, Entry | undefined>,
  commentProblems: readonly Problem[],
): IssueSnapshot {
  const issues: Issue[] = [];
  const problems: Problem[] = [];
  for (const record of records) {
    const entry = entries.get(recordPath(record.location));
    if (!entry) {
      problems.push(missingRecord(record.id, record.location));
      continue;
    }
    if (entry.parsed.issue) issues.push(entry.parsed.issue);
    if (entry.parsed.problem) problems.push(entry.parsed.problem);
  }
  problems.push(...locationProblems);
  return {
    issues: Object.freeze(issues),
    byId: new Map(issues.map((issue) => [issue.id, issue])),
    problems: deepFreeze(problems),
    commentProblems,
    version: nextVersion++,
  };
}

/**
 * The store's parsed issues, revalidated against each record file's stats:
 * unchanged files cost a stat, and only new or rewritten files are read and
 * parsed. comments.jsonl problem results are revalidated the same way. While
 * the store watcher reports no change since the last scan, that scan is reused.
 * Writes from this process are visible on the next call; writes from another
 * process once the watcher sees them.
 */
export function readSnapshot(): IssueSnapshot {
  return timePhase("storeRead", () => {
    ensurePullRequestMergePolicyRewritten();
    const snapshot = trustedSnapshot() ?? revalidateSnapshot();
    noteStoreSize(snapshot.issues.length);
    return snapshot;
  });
}

// Inside a lock hold the caller may be reading back its own direct writes,
// which count as a change only once the hold releases.
function trustedSnapshot(): IssueSnapshot | undefined {
  if (
    cache?.dir !== issuesDir ||
    watchedStoreDir() !== issuesDir ||
    holdsIssuesStoreLock() ||
    cache.changesAtScan !== storeChangeCount() ||
    Date.now() - cache.scannedAtMs >= TRUSTED_SNAPSHOT_MAX_AGE_MS
  ) {
    return undefined;
  }
  return cache.snapshot;
}

function revalidateSnapshot(): IssueSnapshot {
  // Both captured before any stat: a write racing this scan reads as recent,
  // and the change it makes forces the next read to scan again.
  const changesAtScan = storeChangeCount();
  const nowMs = Date.now();
  const prior = cache?.dir === issuesDir ? cache : undefined;
  const { records, problems: locationProblems } = locateAllRecords();
  const recordStats = new Map<string, BigIntStats | undefined>();
  for (const record of records) {
    const path = recordPath(record.location);
    recordStats.set(path, statSync(path, { bigint: true, throwIfNoEntry: false }) ?? undefined);
  }
  const recordsChanged =
    !prior ||
    !sameRecords(records, prior.records) ||
    !sameProblems(locationProblems, prior.locationProblems);
  let issuesChanged = recordsChanged;
  const entries = new Map<string, Entry | undefined>();
  const comments = new Map<string, CommentEntry>();
  const commentProblems: Problem[] = [];
  let commentsChanged = !prior;
  for (const record of records) {
    const path = recordPath(record.location);
    const priorEntry = prior?.entries.get(path);
    const stats = recordStats.get(path);
    const entry = stats ? revalidate(record, stats, priorEntry, nowMs) : undefined;
    if (entry?.parsed !== priorEntry?.parsed) issuesChanged = true;
    entries.set(path, entry);
    const commentsPath = join(record.location.dir, "comments.jsonl");
    if (!entry?.parsed.issue) {
      if (prior?.comments.has(commentsPath)) commentsChanged = true;
      continue;
    }

    const commentStats = statSync(commentsPath, {
      bigint: true,
      throwIfNoEntry: false,
    });
    const previous = prior?.comments.get(commentsPath);
    const commentEntry = revalidateComments(record.id, commentsPath, commentStats, previous, nowMs);
    comments.set(commentsPath, commentEntry);
    if (commentEntry.problems !== previous?.problems) commentsChanged = true;
    if (commentEntry.problems.length > 0) commentProblems.push(...commentEntry.problems);
  }
  if (recordsChanged) commentsChanged = true;
  const published =
    prior && !commentsChanged ? prior.snapshot.commentProblems : deepFreeze(commentProblems);
  let snapshot: IssueSnapshot;
  if (prior && !issuesChanged && !commentsChanged) {
    snapshot = prior.snapshot;
  } else if (prior && !issuesChanged) {
    snapshot = { ...prior.snapshot, commentProblems: published };
  } else {
    snapshot = build(records, locationProblems, entries, published);
  }
  cache = {
    dir: issuesDir,
    records,
    locationProblems,
    entries,
    comments,
    snapshot,
    changesAtScan,
    scannedAtMs: nowMs,
  };
  return snapshot;
}
