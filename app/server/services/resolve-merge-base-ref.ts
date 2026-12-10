import { readFileSync, statSync } from "fs";
import { getOriginRemoteUrl, refExists, refSha, runGit } from "./git-read.js";
import { runGitWrite } from "./git-write.js";
import { IssueError } from "./errors.js";
import { readMigratedSnapshot, type IssueSnapshot } from "./issues.js";
import { requireStoryMergeBaseContext } from "./merge-base-task.js";
import { requireProjectWorkspace } from "./project-workspace.js";
import { projectContaining } from "./subtree.js";

const REMOTE_REF_NOT_FOUND = "couldn't find remote ref";

// A fetch of the merge base this recent, by anyone, stands in for a new one:
// a change pushed to origin since then can go unseen for this long.
const RECENT_FETCH_MS = 60_000;

export type ResolveMergeBaseRefOptions = { fetch?: boolean };

/** Local `refs/remotes/origin/<mergeBase>`, or null when that ref is absent. */
async function localOriginRef(
  cwd: string,
  mergeBase: string,
): Promise<string | null> {
  const ref = `refs/remotes/origin/${mergeBase}`;
  return (await refExists(cwd, ref)) ? `origin/${mergeBase}` : null;
}

/**
 * `origin/<mergeBase>` when FETCH_HEAD records fetching that branch within
 * RECENT_FETCH_MS and the remote-tracking ref still names what was fetched.
 */
async function recentlyFetchedOriginRef(
  cwd: string,
  mergeBase: string,
): Promise<string | null> {
  let text: string;
  try {
    const fetchHead = (
      await runGit(["rev-parse", "--path-format=absolute", "--git-path", "FETCH_HEAD"], cwd)
    ).trim();
    if (Date.now() - statSync(fetchHead).mtimeMs >= RECENT_FETCH_MS) return null;
    text = readFileSync(fetchHead, "utf8");
  } catch {
    return null;
  }
  const fetchedSha = text
    .split("\n")
    .find((line) => line.includes(`\tbranch '${mergeBase}' of `))
    ?.split("\t")[0];
  if (!fetchedSha) return null;
  const trackingSha = await refSha(cwd, `refs/remotes/origin/${mergeBase}`);
  return trackingSha === fetchedSha ? `origin/${mergeBase}` : null;
}

/**
 * Remote-tracking ref when `origin` exists, otherwise the merge-base name.
 * `fetch: false` reads only the local remote-tracking ref; otherwise origin is
 * fetched unless it just was.
 */
export async function resolveMergeBaseRef(
  cwd: string,
  mergeBase: string,
  opts?: ResolveMergeBaseRefOptions,
): Promise<string> {
  const originUrl = await getOriginRemoteUrl(cwd);
  if (originUrl === null) {
    return mergeBase;
  }
  if (opts?.fetch === false) {
    // Offline view: missing remote-tracking ref falls back to the merge-base branch name.
    return (await localOriginRef(cwd, mergeBase)) ?? mergeBase;
  }
  const recent = await recentlyFetchedOriginRef(cwd, mergeBase);
  if (recent) return recent;

  try {
    await runGitWrite(["fetch", "origin", mergeBase], cwd);
    return `origin/${mergeBase}`;
  } catch (err) {
    if (
      err instanceof IssueError &&
      err.code === "git-failed" &&
      err.message.includes(REMOTE_REF_NOT_FOUND)
    ) {
      return mergeBase;
    }
    throw err;
  }
}

/** Derived on read from the Story worktree. Not stored. */
export async function storyMergeBaseRef(
  storyId: string,
  snapshot: IssueSnapshot = readMigratedSnapshot(),
): Promise<string> {
  const { detail, mergeBase } = requireStoryMergeBaseContext(storyId, snapshot);
  const projectId = projectContaining(detail, snapshot.byId);
  if (!projectId) {
    throw new IssueError("not_found", `no project contains story "${storyId}"`);
  }
  const workspace = requireProjectWorkspace(projectId);
  return resolveMergeBaseRef(workspace, mergeBase);
}
