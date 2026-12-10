import chokidar, { type FSWatcher } from "chokidar";
import { basename, dirname, join, relative, sep } from "path";
import { issuesDir } from "../config.js";
import type {
  IssueEventScope,
  IssueEventType,
} from "../schemas.js";
import { publishFrame } from "./conversation-stream.js";
import { noteStoreChange, setWatchedStoreDir } from "./store-changes.js";

export const ISSUES_TOPIC = "issues";

let watcher: FSWatcher | null = null;

// Only an Effort directory holds `roots/` and `items/`; a path under either
// belongs to the work root or item named by the next segment.
const EFFORT_CHILD_DIRS = new Set(["roots", "items"]);

export function issueIdFromPath(baseDir: string, filePath: string): string | null {
  const rel = relative(baseDir, filePath);
  if (!rel || rel.startsWith("..")) return null;
  const [id, child, nestedId] = rel.split(sep);
  if (child && nestedId && EFFORT_CHILD_DIRS.has(child)) return nestedId;
  return id || null;
}

function pathInDir(normalized: string, dirName: string): boolean {
  return (
    normalized.endsWith(`/${dirName}`) || normalized.includes(`/${dirName}/`)
  );
}

export function scopeFromPath(filePath: string): IssueEventScope {
  if (basename(filePath) === "comments.jsonl") return "comments";
  const normalized = filePath.replace(/\\/g, "/");
  if (pathInDir(normalized, "attachments")) return "attachments";
  if (pathInDir(normalized, "validation")) return "validation";
  return "issue";
}

function emit(type: IssueEventType, filePath: string): void {
  const id = issueIdFromPath(issuesDir, filePath);
  if (!id) return;
  publishFrame(ISSUES_TOPIC, {
    event: { type, id, scope: scopeFromPath(filePath) },
    persist: false,
  });
}

// The store lock and migration markers (dot-files at the store root) and
// atomic-write temp files change no issue; each would otherwise refetch every
// list reader.
function isWriteScaffolding(filePath: string): boolean {
  const name = basename(filePath);
  if (name.endsWith(".issue-tmp")) return true;
  return dirname(filePath) === issuesDir && name.startsWith(".");
}

// Raw events arrive as soon as the write lands, before awaitWriteFinish settles
// it into an add or change, so readers stop trusting their snapshot right away.
function noteRawChange(_event: string, name: string | null, details: unknown): void {
  const watchedPath = (details as { watchedPath?: unknown } | undefined)?.watchedPath;
  if (name && typeof watchedPath === "string" && isWriteScaffolding(join(watchedPath, name))) {
    return;
  }
  noteStoreChange();
}

/** Start the issues-dir watcher once; publishes frames on the `issues` topic. */
export function startIssueEventsWatcher(): void {
  if (watcher) return;
  watcher = chokidar.watch(issuesDir, {
    ignoreInitial: true,
    ignored: isWriteScaffolding,
    awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 20 },
  });
  watcher
    .on("raw", noteRawChange)
    .on("ready", () => setWatchedStoreDir(issuesDir))
    .on("add", (path) => emit("add", path))
    .on("change", (path) => emit("change", path))
    .on("unlink", (path) => emit("unlink", path))
    .on("unlinkDir", (path) => emit("unlink-dir", path))
    .on("error", (err) => {
      setWatchedStoreDir(undefined);
      console.error("issues watcher error:", err);
    });
}
