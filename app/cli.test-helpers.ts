import { spawnSync } from "child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { afterEach, beforeEach } from "vitest";
import { writeWorkRoot } from "./server/services/effort-store.test-helpers.js";

// Drive the CLI against a throwaway ISSUES_DIR. In-process cases use
// runIssueCli; the --help cold-boot spawns the real `issue` bin from outside
// app/, the way agents invoke it from Story worktrees.
export const appDir = dirname(fileURLToPath(import.meta.url));
export const binPath = join(appDir, "bin", "issue.mjs");

export let dir: string;
let clock = 0;

export function env() {
  return {
    ISSUES_DIR: dir,
    ISSUE_TRACKER_SKIP_MODEL_SLUG_SYNC: "1",
  };
}

export function nextAt(): string {
  clock += 1;
  return new Date(Date.UTC(2026, 6, 10, 14, 0, clock)).toISOString();
}

export function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

/** Work root `id` in Effort `<project>-effort`, written with the Effort when absent. */
export function writeRoot(id: string, project: string, fields: Record<string, unknown> = {}): void {
  writeWorkRoot(dir, { id, effort: `${project}-effort`, project, ...fields });
}

export function conversationsRoot(): string {
  return join(dirname(dir), "conversations");
}

export function spawnCliColdBoot(
  args: string[],
): { stdout: string; stderr: string; status: number | null } {
  const result = spawnSync(process.execPath, [binPath, ...args], {
    cwd: dir,
    env: {
      ...process.env,
      ISSUES_DIR: dir,
      ISSUE_TRACKER_SKIP_MODEL_SLUG_SYNC: "1",
    },
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    status: result.status,
  };
}

export function issueJsonField<T>(id: string, key: string): T {
  const raw = JSON.parse(readFileSync(join(dir, id, "issue.json"), "utf8"));
  return raw[key];
}

export function blockedByOf(id: string): string[] {
  return issueJsonField(id, "blockedBy");
}

export function useCliTestFixtures(): void {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "issue-tracker-cli-"));
    clock = 0;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

/**
 * Node `--import` data URL that records every ESM import and CJS require() URL
 * to `process.env.CLI_LOAD_LOG`.
 */
export function buildCliLoadProbeBootUrl(): string {
  const bootSrc = `
import { appendFileSync } from "node:fs";
import Module from "node:module";
const logPath = process.env.CLI_LOAD_LOG;
Module.registerHooks({
  load(url, context, nextLoad) {
    appendFileSync(logPath, url + "\\n");
    return nextLoad(url, context);
  },
});
`;
  return `data:text/javascript,${encodeURIComponent(bootSrc)}`;
}

/**
 * Node `--import` data URL that logs `stat` and `read` filesystem operations
 * on `node:fs` to `process.env.CLI_FS_LOG`.
 */
export function buildCliFsProbeBootUrl(): string {
  const bootSrc = `
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";

const logPath = process.env.CLI_FS_LOG;
const rawAppend = fs.appendFileSync.bind(fs);

function wrap(target, method, op) {
  const orig = target[method];
  target[method] = function (p, ...rest) {
    if (typeof p === "string" || p instanceof URL) {
      const abs = p instanceof URL ? p.pathname : resolve(p);
      rawAppend(logPath, op + "\\t" + abs + "\\n");
    }
    return orig.call(this, p, ...rest);
  };
}

wrap(fs, "statSync", "stat");
for (const method of ["readFileSync", "openSync", "createReadStream"]) {
  wrap(fs, method, "read");
}
for (const method of ["readFile", "open"]) {
  wrap(fs.promises, method, "read");
}
syncBuiltinESMExports();
`;
  return `data:text/javascript,${encodeURIComponent(bootSrc)}`;
}
