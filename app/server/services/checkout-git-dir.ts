import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

function isMissingPathError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

export function canonicalPath(path: string): string {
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
export function resolveWorktreeGitDir(worktreePath: string): string | undefined {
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
