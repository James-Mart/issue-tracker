import { join, relative, sep } from "node:path";
import type { FSWatcher } from "chokidar";
import { cachedPromise } from "@/lib/cached-promise";
import { IssueError } from "./errors.js";
import {
  getOriginRemoteUrl,
  revListAheadBehind,
  revListCount,
  runGit,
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
      this.shasByQuestion.set(question, shas);
      this.values.delete(question);
    }
    return cachedPromise(this.values, question, compute);
  }
}

/**
 * Ref-derived facts for the repository at `workspace`: one ref snapshot, and
 * counts computed from the SHAs in it. Reads git only for what it has not
 * already computed from the same SHAs.
 */
export class GitFacts {
  private readonly snapshot: CachedRead<RefSnapshot>;
  private readonly origin: CachedRead<boolean>;
  private readonly divergences = new ShaKeyedFacts<{
    ahead: number;
    behind: number;
  }>();
  private readonly counts = new ShaKeyedFacts<number>();

  constructor(private readonly workspace: string) {
    this.snapshot = new CachedRead(() => readRefSnapshot(workspace));
    this.origin = new CachedRead(() =>
      getOriginRemoteUrl(workspace).then((url) => url !== null),
    );
  }

  refSnapshot(): Promise<RefSnapshot> {
    return this.snapshot.read();
  }

  hasOrigin(): Promise<boolean> {
    return this.origin.read();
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

  markRefsStale(): void {
    this.snapshot.markStale();
  }

  /** Git config can change both upstreams and remotes: the next read re-reads both. */
  markConfigStale(): void {
    this.snapshot.markStale();
    this.origin.markStale();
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

const WATCHED_TOP_LEVEL = new Set([
  "HEAD",
  "index",
  "config",
  "packed-refs",
  "refs",
  "worktrees",
]);

/**
 * True for the paths under `commonDir` worth watching: refs, packed refs,
 * config, and each worktree's HEAD and index (the main worktree's sit at the
 * top level). Objects, logs and hooks are left unwatched, and so are the lock
 * files git renames into place.
 */
function isWatchedGitPath(commonDir: string, path: string): boolean {
  const rel = relative(commonDir, path);
  if (rel === "") return true;
  if (rel.endsWith(".lock")) return false;
  const [top, ...rest] = rel.split(sep);
  if (rest.length === 0) return WATCHED_TOP_LEVEL.has(top ?? "");
  if (top === "refs") return true;
  if (top === "worktrees") {
    return (
      rest.length === 1 ||
      (rest.length === 2 && (rest[1] === "HEAD" || rest[1] === "index"))
    );
  }
  return false;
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
    ignored: (path) => !isWatchedGitPath(commonDir, path),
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
    const commonDir = (
      await runGit(
        ["rev-parse", "--path-format=absolute", "--git-common-dir"],
        workspace,
      )
    ).trim();
    const facts = new GitFacts(workspace);
    const configPath = join(commonDir, "config");
    const watcher = await watchRefState(commonDir, {
      onChange: (path) => {
        if (path === configPath) facts.markConfigStale();
        else facts.markRefsStale();
      },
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
