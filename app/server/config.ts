import { existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

export const PORT = Number(process.env.PORT ?? 8061);

const serverDir = fileURLToPath(new URL(".", import.meta.url));
export const appDir = join(serverDir, "..");
export const pluginDir = join(appDir, "..");
const defaultIssuesDir = join(pluginDir, "issues");

/** The issues store a process with `env` opens. */
export function issuesDirFor(env: NodeJS.ProcessEnv): string {
  return env.ISSUES_DIR ?? defaultIssuesDir;
}

export let issuesDir = issuesDirFor(process.env);
export let storeReadOnly = process.env.ISSUE_TRACKER_STORE_READ_ONLY === "1";
export let trackerGuest = process.env.ISSUE_TRACKER_GUEST === "1";
/** Peer of `issuesDir` — never nested under or written through the issues store. */
export let conversationsDir = join(dirname(issuesDir), "conversations");
/** Peer of `issuesDir` / `conversationsDir` — durable SDK model catalog. */
export let modelSlugCatalogPath = join(
  dirname(issuesDir),
  "model-slug-catalog.json",
);
/** Peer of `issuesDir` — persisted app-level settings edited at runtime. */
export let appConfigPath = join(dirname(issuesDir), "app-config.json");
/** Peer of `issuesDir`, beside `app-config.json` — implement and plan model matrices. */
export let discriminatorPath = join(dirname(issuesDir), "discriminator.json");
/** Peer of `issuesDir`, beside `discriminator.json` — settings pins and built-in pin overrides. */
export let modelPinsPath = join(dirname(issuesDir), "model-pins.json");
/** Peer of `issuesDir` — local git mirror of the store; never nested under issues. */
export let backupMirrorDir = join(dirname(issuesDir), "backup-mirror");
/** Peer of `issuesDir` — engine-written backup run state; not `app-config.json`. */
export let backupStatusPath = join(dirname(issuesDir), "backup-status.json");
/** Peer of `issuesDir` — API process logs and crash reports. */
export let logsDir = join(dirname(issuesDir), "logs");
/** Peer of `issuesDir` — review-owned runtime records. Not conversation agent stacks. */
export let reviewRuntimesDir = join(dirname(issuesDir), "review-runtimes");
/** Peer of `issuesDir` — one directory per outline holding its replay tree, Storybook, and leases. */
export let outlineMockupsDir = join(dirname(issuesDir), "outline-mockups");
/** Peer of `issuesDir` — timing traces of the processes that serve this store. */
export let tracesDir = join(dirname(issuesDir), "traces");

export function refreshStorePathsFromEnv(): void {
  issuesDir = issuesDirFor(process.env);
  storeReadOnly = process.env.ISSUE_TRACKER_STORE_READ_ONLY === "1";
  trackerGuest = process.env.ISSUE_TRACKER_GUEST === "1";
  conversationsDir = join(dirname(issuesDir), "conversations");
  modelSlugCatalogPath = join(
    dirname(issuesDir),
    "model-slug-catalog.json",
  );
  appConfigPath = join(dirname(issuesDir), "app-config.json");
  discriminatorPath = join(dirname(issuesDir), "discriminator.json");
  modelPinsPath = join(dirname(issuesDir), "model-pins.json");
  backupMirrorDir = join(dirname(issuesDir), "backup-mirror");
  backupStatusPath = join(dirname(issuesDir), "backup-status.json");
  logsDir = join(dirname(issuesDir), "logs");
  reviewRuntimesDir = join(dirname(issuesDir), "review-runtimes");
  outlineMockupsDir = join(dirname(issuesDir), "outline-mockups");
  tracesDir = join(dirname(issuesDir), "traces");
}

// Cursor SDK credential. Read once here so every `@cursor/sdk` call can pass it
// explicitly (see `services/agent-sdk.ts`) rather than relying on the SDK's
// ambient `CURSOR_API_KEY` fallback.
export const cursorApiKey = process.env.CURSOR_API_KEY;

// Forum credential store for `file_cursor_sdk_bug`. Deliberately outside the
// plugin: this directory has a git remote, and `~/.cursor/skills_and_plugins.zip`
// archives the whole plugin tree regardless of `.gitignore`.
export const forumCredDir =
  process.env.FORUM_CRED_DIR ?? "/root/.cursor/credentials/issue-tracker-forum";

export const isProdEnv = process.env.NODE_ENV === "production";
export const distDir = join(appDir, "dist");
export const hasBuiltClient = existsSync(distDir);
export const listenPort = PORT;
