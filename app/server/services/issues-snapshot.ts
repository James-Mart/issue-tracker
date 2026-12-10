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

// Without a watcher, another process's write inside this window goes unseen.
const INVOCATION_SNAPSHOT_MAX_AGE_MS = 2_000;

interface Scan {
  dir: string;
  changesAtScan: number;
  scannedAtMs: number;
  invocation: number | undefined;
}

let cache:
  | (Scan & {
      records: LocatedRecord[];
      locationProblems: readonly Problem[];
      // Keyed by record path, so a record that moves is read afresh.
      entries: Map<string, Entry | undefined>;
      snapshot: IssueSnapshot;
    })
  | undefined;
let commentCache:
  | (Scan & {
      // The snapshot whose issues these problems cover.
      snapshot: IssueSnapshot;
      // Keyed by comments.jsonl path.
      comments: Map<string, CommentEntry>;
      problems: readonly Problem[];
    })
  | undefined;
let nextVersion = 1;
let invocation: number | undefined;
let nextInvocation = 1;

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
    version: nextVersion++,
  };
}

/**
 * The store's parsed issues, revalidated against each record file's stats:
 * unchanged files cost a stat, and only new or rewritten files are read and
 * parsed. While the store watcher reports no change since the last scan, that
 * scan is reused, and so is a scan from the same `withInvocationSnapshots`
 * call for a moment. Writes from this process are visible on the next call;
 * writes from another process once the watcher sees them.
 */
export function readSnapshot(): IssueSnapshot {
  return timePhase("storeRead", () => {
    ensurePullRequestMergePolicyRewritten();
    const snapshot = trustedSnapshot() ?? revalidateSnapshot();
    noteStoreSize(snapshot.issues.length);
    return snapshot;
  });
}

/** Run one CLI invocation, which may reuse its own scans without a watcher. */
export async function withInvocationSnapshots<T>(fn: () => Promise<T>): Promise<T> {
  const id = nextInvocation++;
  invocation = id;
  try {
    return await fn();
  } finally {
    if (invocation === id) invocation = undefined;
  }
}

// Inside a lock hold the caller may be reading back its own direct writes,
// which count as a change only once the hold releases.
function isTrusted(scan: Scan | undefined): boolean {
  if (
    scan?.dir !== issuesDir ||
    holdsIssuesStoreLock() ||
    scan.changesAtScan !== storeChangeCount()
  ) {
    return false;
  }
  const ageMs = Date.now() - scan.scannedAtMs;
  if (watchedStoreDir() === issuesDir) return ageMs < TRUSTED_SNAPSHOT_MAX_AGE_MS;
  return (
    scan.invocation !== undefined &&
    scan.invocation === invocation &&
    ageMs < INVOCATION_SNAPSHOT_MAX_AGE_MS
  );
}

function trustedSnapshot(): IssueSnapshot | undefined {
  return isTrusted(cache) ? cache?.snapshot : undefined;
}

// Both captured before any stat: a write racing a scan reads as recent, and
// the change it makes forces the next read to scan again.
function startScan(): Scan {
  return {
    dir: issuesDir,
    changesAtScan: storeChangeCount(),
    scannedAtMs: Date.now(),
    invocation,
  };
}

function revalidateSnapshot(): IssueSnapshot {
  const scan = startScan();
  const nowMs = scan.scannedAtMs;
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
  for (const record of records) {
    const path = recordPath(record.location);
    const priorEntry = prior?.entries.get(path);
    const stats = recordStats.get(path);
    const entry = stats ? revalidate(record, stats, priorEntry, nowMs) : undefined;
    if (entry?.parsed !== priorEntry?.parsed) issuesChanged = true;
    entries.set(path, entry);
  }
  const snapshot =
    prior && !issuesChanged ? prior.snapshot : build(records, locationProblems, entries);
  cache = { ...scan, records, locationProblems, entries, snapshot };
  return snapshot;
}

/**
 * Malformed-comment problems for the issues of the latest `readSnapshot`,
 * revalidated against each comments.jsonl's stats and trusted on the same
 * terms as that snapshot. The same array is returned until a problem changes.
 */
export function readCommentProblems(): readonly Problem[] {
  return timePhase("storeRead", revalidateCommentProblems);
}

function revalidateCommentProblems(): readonly Problem[] {
  if (cache?.dir !== issuesDir) return Object.freeze([]);
  if (isTrusted(commentCache) && commentCache?.snapshot === cache.snapshot) {
    return commentCache.problems;
  }
  const scan = startScan();
  const prior = commentCache?.dir === cache.dir ? commentCache : undefined;
  const comments = new Map<string, CommentEntry>();
  const problems: Problem[] = [];
  let changed = !prior;
  for (const record of cache.records) {
    if (!cache.entries.get(recordPath(record.location))?.parsed.issue) continue;
    const path = join(record.location.dir, "comments.jsonl");
    const stats = statSync(path, { bigint: true, throwIfNoEntry: false });
    const previous = prior?.comments.get(path);
    const entry = revalidateComments(record.id, path, stats, previous, scan.scannedAtMs);
    comments.set(path, entry);
    if (entry.problems !== previous?.problems) changed = true;
    problems.push(...entry.problems);
  }
  if (prior && comments.size !== prior.comments.size) changed = true;
  commentCache = {
    ...scan,
    snapshot: cache.snapshot,
    comments,
    problems: prior && !changed ? prior.problems : deepFreeze(problems),
  };
  return commentCache.problems;
}
