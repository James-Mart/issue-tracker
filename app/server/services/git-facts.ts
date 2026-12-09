import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { FSWatcher } from "chokidar";
import { cachedPromise } from "@/lib/cached-promise";
import { IssueError } from "./errors.js";
import {
  getOriginRemoteUrl,
  porcelainDirtyPaths,
  readListedWorktrees,
  revListAheadBehind,
  revListCount,
  revListShas,
  runGit,
  type ListedWorktree,
} from "./git-read.js";

export interface ResolvedRef {
  ref: string;
  sha: string;
}

export interface BranchUpstream extends ResolvedRef {
  /** Abbreviated name, as `git rev-parse --abbrev-ref <branch>@{upstream}` prints it. */
  short: string;
}

export interface BranchDivergence {
  upstream?: string;
  ahead: number;
  behind: number;
}

interface SnapshotRef {
  sha: string;
  /** Configured upstream. Its ref may be absent from the snapshot. */
  upstream?: { ref: string; short: string };
}

/** Every ref in one repository at one moment, keyed by full ref name. */
export interface RefSnapshot {
  refs: Map<string, SnapshotRef>;
}

/** `ref` with its SHA, or undefined when the snapshot has no such ref. */
export function resolveRef(
  snapshot: RefSnapshot,
  ref: string,
): ResolvedRef | undefined {
  const entry = snapshot.refs.get(ref);
  return entry ? { ref, sha: entry.sha } : undefined;
}

function requireRef(snapshot: RefSnapshot, ref: string): ResolvedRef {
  const resolved = resolveRef(snapshot, ref);
  if (!resolved) {
    throw new IssueError("git-failed", `ref "${ref}" does not exist`);
  }
  return resolved;
}

/** `branchName`'s upstream when one is configured and its ref exists locally. */
export function branchUpstream(
  snapshot: RefSnapshot,
  branchName: string,
): BranchUpstream | undefined {
  const configured = snapshot.refs.get(`refs/heads/${branchName}`)?.upstream;
  if (!configured) return undefined;
  const resolved = resolveRef(snapshot, configured.ref);
  return resolved ? { ...resolved, short: configured.short } : undefined;
}

const REF_SNAPSHOT_FORMAT =
  "%(refname)%00%(objectname)%00%(upstream)%00%(upstream:short)";

async function readRefSnapshot(workspace: string): Promise<RefSnapshot> {
  const output = await runGit(
    ["for-each-ref", `--format=${REF_SNAPSHOT_FORMAT}`],
    workspace,
  );
  const refs = new Map<string, SnapshotRef>();
  for (const line of output.split("\n")) {
    if (line.length === 0) continue;
    const [ref, sha, upstreamRef, upstreamShort] = line.split("\0");
    if (!ref || !sha || upstreamRef === undefined || upstreamShort === undefined) {
      throw new IssueError(
        "git-failed",
        `git for-each-ref returned ${JSON.stringify(line)}`,
      );
    }
    refs.set(ref, {
      sha,
      ...(upstreamRef
        ? { upstream: { ref: upstreamRef, short: upstreamShort } }
        : {}),
    });
  }
  return { refs };
}

/**
 * A value read from git that stays current until marked stale. Concurrent
 * readers share one read; a failed read is retried by the next reader.
 */
class CachedRead<T> {
  private readonly slot = new Map<string, Promise<T>>();

  constructor(private readonly load: () => Promise<T>) {}

  markStale(): void {
    this.slot.clear();
  }

  read(): Promise<T> {
    return cachedPromise(this.slot, "value", this.load);
  }
}

const MAX_SHA_FACTS = 512;

/**
 * One value per question about named refs, recomputed only when the SHAs it
 * was computed from change. Concurrent readers share one computation.
 */
class ShaKeyedFacts<T> {
  private readonly values = new Map<string, Promise<T>>();
  private readonly shasByQuestion = new Map<string, string>();

  read(refs: ResolvedRef[], compute: () => Promise<T>): Promise<T> {
    const question = refs.map(({ ref }) => ref).join(" ");
    const shas = refs.map(({ sha }) => sha).join(" ");
    if (this.shasByQuestion.get(question) !== shas) {
      if (
        !this.shasByQuestion.has(question) &&
        this.shasByQuestion.size >= MAX_SHA_FACTS
      ) {
        const oldest = this.shasByQuestion.keys().next().value;
        if (oldest !== undefined) {
          this.shasByQuestion.delete(oldest);
          this.values.delete(oldest);
        }
      }
      this.shasByQuestion.set(question, shas);
      this.values.delete(question);
    }
    return cachedPromise(this.values, question, compute);
  }
}

/**
 * One value per key, kept for at most `ttlMs` and cleared on demand.
 * Concurrent readers share one load; a failed load is retried by the next
 * reader.
 */
class ExpiringReads<T> {
  private readonly values = new Map<string, Promise<T>>();
  private readonly expiresAt = new Map<string, number>();

  constructor(private readonly ttlMs: number) {}

  read(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const expiry = this.expiresAt.get(key);
    if (expiry !== undefined && now >= expiry) {
      this.values.delete(key);
      this.expiresAt.delete(key);
    }
    if (!this.values.has(key)) {
      this.expiresAt.set(key, now + this.ttlMs);
    }
    return cachedPromise(this.values, key, load);
  }

  markStale(key: string): void {
    this.values.delete(key);
    this.expiresAt.delete(key);
  }

  markAllStale(): void {
    this.values.clear();
    this.expiresAt.clear();
  }
}

const DIRTY_PATHS_TTL_MS = 5_000;

function isMissingPathError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (err) {
    // A watched directory can be unlinked before its event is handled; fall
    // back to a lexical absolute path so cache keys still match.
    if (isMissingPathError(err)) return resolve(path);
    throw err;
  }
}

/**
 * Resolve a checkout's git directory (`<commonDir>` for a main worktree, or
 * `<commonDir>/worktrees/<name>` for a linked worktree) without launching git.
 * Returns `undefined` when `.git` is absent or unreadable as a gitdir pointer.
 */
function resolveWorktreeGitDir(worktreePath: string): string | undefined {
  const dotGit = join(worktreePath, ".git");
  try {
    const stats = statSync(dotGit);
    if (stats.isDirectory()) return canonicalPath(dotGit);
    if (!stats.isFile()) return undefined;
    const firstLine = readFileSync(dotGit, "utf8").split("\n", 1)[0]?.trim();
    if (!firstLine?.startsWith("gitdir:")) return undefined;
    const target = firstLine.slice("gitdir:".length).trim();
    if (target.length === 0) return undefined;
    return canonicalPath(resolve(worktreePath, target));
  } catch (err) {
    // A worktree directory can vanish between checks; leave it unmapped so
    // watcher events invalidate it conservatively.
    if (isMissingPathError(err)) return undefined;
    throw err;
  }
}

/**
 * Cached git facts for the repository at `workspace`: one ref snapshot, counts
 * computed from the SHAs in it, listed worktrees, and per-worktree dirty paths
 * (kept for at most 5 s between index/ref changes). Reads git only for what is
 * stale or has not already been computed.
 */
export class GitFacts {
  private readonly snapshot: CachedRead<RefSnapshot>;
  private readonly origin: CachedRead<boolean>;
  private readonly worktrees: CachedRead<ListedWorktree[]>;
  private readonly divergences = new ShaKeyedFacts<{
    ahead: number;
    behind: number;
  }>();
  private readonly counts = new ShaKeyedFacts<number>();
  private readonly unreachableShaSets = new ShaKeyedFacts<readonly string[]>();
  private readonly dirtyPathsByWorktree = new ExpiringReads<string[]>(
    DIRTY_PATHS_TTL_MS,
  );
  private readonly gitDirByWorktree = new Map<string, string | undefined>();

  constructor(private readonly workspace: string) {
    this.snapshot = new CachedRead(() => readRefSnapshot(workspace));
    this.origin = new CachedRead(() =>
      getOriginRemoteUrl(workspace).then((url) => url !== null),
    );
    this.worktrees = new CachedRead(() => readListedWorktrees(workspace));
  }

  refSnapshot(): Promise<RefSnapshot> {
    return this.snapshot.read();
  }

  hasOrigin(): Promise<boolean> {
    return this.origin.read();
  }

  listedWorktrees(): Promise<ListedWorktree[]> {
    return this.worktrees.read();
  }

  /**
   * Dirty paths in `worktreePath`, cached for at most `DIRTY_PATHS_TTL_MS` and
   * invalidated earlier when that worktree's index/HEAD or the workspace's refs
   * change.
   */
  dirtyPaths(worktreePath: string): Promise<string[]> {
    const key = resolve(worktreePath);
    if (!this.gitDirByWorktree.has(key)) {
      this.gitDirByWorktree.set(key, resolveWorktreeGitDir(key));
    }
    return this.dirtyPathsByWorktree.read(key, () => porcelainDirtyPaths(key));
  }

  /**
   * `branchName` against its upstream, or against `trunk` when no upstream
   * resolves: commits only on the branch (`ahead`) and only on the other side
   * (`behind`).
   */
  async branchDivergence(
    branchName: string,
    trunk: string,
  ): Promise<BranchDivergence> {
    const snapshot = await this.refSnapshot();
    const branch = requireRef(snapshot, `refs/heads/${branchName}`);
    const upstream = branchUpstream(snapshot, branchName);
    const base = upstream ?? requireRef(snapshot, `refs/heads/${trunk}`);
    const { ahead, behind } = await this.divergences.read([base, branch], () =>
      revListAheadBehind(this.workspace, base.sha, branch.sha),
    );
    return { ...(upstream ? { upstream: upstream.short } : {}), ahead, behind };
  }

  /** Count of commits reachable from `tip` and from none of `excluded`. */
  unreachableCount(tip: ResolvedRef, excluded: ResolvedRef[]): Promise<number> {
    return this.counts.read([tip, ...excluded], () =>
      revListCount(
        this.workspace,
        excluded.length > 0
          ? [tip.sha, "--not", ...excluded.map(({ sha }) => sha)]
          : [tip.sha],
      ),
    );
  }

  /** Subset of `tips` reachable from none of `excluded`. */
  async unreachableShas(
    tips: readonly string[],
    excluded: ResolvedRef[],
  ): Promise<readonly string[]> {
    if (tips.length === 0) return [];
    if (excluded.length === 0) {
      // With no excluded refs in the snapshot, every listed tip is unreachable.
      return tips;
    }
    const refs: ResolvedRef[] = [
      ...tips.map((sha) => ({ ref: `tip:${sha}`, sha })),
      ...excluded,
    ];
    return this.unreachableShaSets.read(refs, async () => {
      const unreachable = new Set(
        await revListShas(this.workspace, [
          ...tips,
          "--not",
          ...excluded.map(({ sha }) => sha),
        ]),
      );
      return tips.filter((sha) => unreachable.has(sha));
    });
  }

  markRefsStale(): void {
    this.snapshot.markStale();
    this.dirtyPathsByWorktree.markAllStale();
    this.gitDirByWorktree.clear();
  }

  /** Git config can change both upstreams and remotes: the next read re-reads both. */
  markConfigStale(): void {
    this.origin.markStale();
    this.markRefsStale();
  }

  markWorktreesStale(): void {
    this.worktrees.markStale();
  }

  markWorktreeDirtyPathsStale(gitDir: string): void {
    for (const [worktree, knownGitDir] of this.gitDirByWorktree) {
      // Unmapped entries (`.git` unreadable at load time) cannot be attributed
      // to a specific worktree, so invalidate them conservatively.
      if (knownGitDir === gitDir || knownGitDir === undefined) {
        this.dirtyPathsByWorktree.markStale(worktree);
        this.gitDirByWorktree.delete(worktree);
      }
    }
  }
}

/** Where a read gets a workspace's facts: the watched cache, or git for that read alone. */
export type GitFactsSource = (workspace: string) => Promise<GitFacts>;

/**
 * Facts read from git for this caller alone. The checks that refuse a push, a
 * merge or a worktree removal read through this, never through `gitFacts`.
 */
export const freshGitFacts: GitFactsSource = async (workspace) =>
  new GitFacts(workspace);

/**
 * One request's facts per workspace, shared by every Story the request
 * derives. `source` decides whether they come from the watched cache or from
 * git for this request alone.
 */
export class RequestGitFacts {
  private readonly byWorkspace = new Map<string, Promise<GitFacts>>();

  constructor(private readonly source: GitFactsSource) {}

  forWorkspace(workspace: string): Promise<GitFacts> {
    return cachedPromise(this.byWorkspace, workspace, () =>
      this.source(workspace),
    );
  }
}

interface RefWatcherHandlers {
  /** `path` under the git common directory was added, changed or removed. */
  onChange(path: string): void;
  /** The watcher can no longer be trusted to report changes. */
  onError(reason: unknown): void;
}

type GitDirPathEffect =
  | { kind: "root" }
  | { kind: "config" }
  | { kind: "refs" }
  | { kind: "worktrees" }
  | { kind: "worktree-dir"; gitDir: string }
  | { kind: "worktree-dirty"; gitDir: string };

const WORKTREE_DIRTY_FILES = new Set(["HEAD", "index"]);
const WORKTREE_LIST_FILES = new Set(["locked", "gitdir"]);

/**
 * Classify a path under `commonDir` into its cache-invalidation effect, or
 * `null` when unwatched (objects, logs, hooks, and `.lock` files git renames
 * into place). Shared by chokidar filtering and change handling so watch
 * coverage and invalidation cannot drift.
 */
function classifyGitDirPath(
  commonDir: string,
  path: string,
): GitDirPathEffect | null {
  const rel = relative(commonDir, path);
  if (rel === "") return { kind: "root" };
  if (rel.endsWith(".lock")) return null;
  const [top, ...rest] = rel.split(sep);
  if (top === "refs") return { kind: "refs" };
  if (rest.length === 0) {
    if (top === "config") return { kind: "config" };
    if (top === "packed-refs") return { kind: "refs" };
    if (WORKTREE_DIRTY_FILES.has(top)) {
      return { kind: "worktree-dirty", gitDir: commonDir };
    }
    if (top === "worktrees") return { kind: "worktrees" };
    return null;
  }
  if (top === "worktrees") {
    const [worktreeName, fileName] = rest;
    if (!worktreeName) return null;
    const worktreeGitDir = canonicalPath(
      join(commonDir, "worktrees", worktreeName),
    );
    if (rest.length === 1) {
      return { kind: "worktree-dir", gitDir: worktreeGitDir };
    }
    if (rest.length === 2) {
      if (WORKTREE_DIRTY_FILES.has(fileName)) {
        return { kind: "worktree-dirty", gitDir: worktreeGitDir };
      }
      if (WORKTREE_LIST_FILES.has(fileName)) {
        return { kind: "worktrees" };
      }
    }
  }
  return null;
}

function handleGitDirChange(
  commonDir: string,
  changedPath: string,
  facts: GitFacts,
): void {
  const effect = classifyGitDirPath(commonDir, changedPath);
  if (!effect) return;
  switch (effect.kind) {
    case "root":
      return;
    case "config":
      facts.markConfigStale();
      return;
    case "refs":
      facts.markRefsStale();
      return;
    case "worktrees":
      facts.markWorktreesStale();
      return;
    case "worktree-dir":
      facts.markWorktreesStale();
      facts.markWorktreeDirtyPathsStale(effect.gitDir);
      return;
    case "worktree-dirty":
      facts.markWorktreeDirtyPathsStale(effect.gitDir);
      return;
  }
}

/** Starts watching a git common directory. Resolves once changes are being reported. */
async function watchRefState(
  commonDir: string,
  handlers: RefWatcherHandlers,
): Promise<FSWatcher> {
  // Loaded on first use so the CLI, which never watches, does not load it.
  const { default: chokidar } = await import("chokidar");
  const watcher = chokidar.watch(commonDir, {
    ignoreInitial: true,
    // Git replaces files by rename; report that at once instead of waiting to
    // pair the unlink with the add.
    atomic: false,
    ignored: (path) => classifyGitDirPath(commonDir, path) === null,
  });
  watcher.on("all", (event, path) => {
    if (event === "unlinkDir" && path === commonDir) {
      // A directory created later at the same path would go unwatched.
      handlers.onError(new Error(`${commonDir} was removed`));
      return;
    }
    handlers.onChange(path);
  });
  watcher.on("error", (err) => handlers.onError(err));
  await new Promise<void>((resolve) => watcher.once("ready", resolve));
  return watcher;
}

interface WatchedFacts {
  facts: GitFacts;
  watcher: FSWatcher;
}

// Null once a workspace's watcher failed: `gitFacts` then reads git per call.
const watchedByWorkspace = new Map<string, Promise<WatchedFacts | null>>();

function turnCachingOff(workspace: string, reason: unknown): void {
  console.error(`git facts caching is off for ${workspace}:`, reason);
  const watched = watchedByWorkspace.get(workspace);
  watchedByWorkspace.set(workspace, Promise.resolve(null));
  void watched?.then((entry) => entry?.watcher.close());
}

async function watchWorkspace(workspace: string): Promise<WatchedFacts | null> {
  try {
    const commonDir = canonicalPath(
      (
        await runGit(
          ["rev-parse", "--path-format=absolute", "--git-common-dir"],
          workspace,
        )
      ).trim(),
    );
    const facts = new GitFacts(workspace);
    const watcher = await watchRefState(commonDir, {
      onChange: (path) => handleGitDirChange(commonDir, path, facts),
      onError: (reason) => turnCachingOff(workspace, reason),
    });
    return { facts, watcher };
  } catch (err) {
    turnCachingOff(workspace, err);
    return null;
  }
}

/**
 * The workspace's shared facts, kept current by one watcher on its git common
 * directory, which its linked worktrees share. A workspace whose watcher
 * failed to start or reported an error gets facts read from git per call.
 */
export const gitFacts: GitFactsSource = async (workspace) => {
  const watched = await cachedPromise(watchedByWorkspace, workspace, () =>
    watchWorkspace(workspace),
  );
  return watched?.facts ?? new GitFacts(workspace);
};

/** @internal Close every watcher and forget every workspace. */
export async function resetGitFactsForTests(): Promise<void> {
  const watched = [...watchedByWorkspace.values()];
  watchedByWorkspace.clear();
  await Promise.all(
    watched.map(async (pending) => (await pending)?.watcher.close()),
  );
}
