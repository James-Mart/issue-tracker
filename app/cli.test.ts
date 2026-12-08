import { spawnSync } from "child_process";
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  appDir,
  binPath,
  dir,
  nextAt,
  spawnCliColdBoot,
  useCliTestFixtures,
  writeIssue,
  writeRoot,
} from "./cli.test-helpers.js";

useCliTestFixtures();

// Upper bounds for cold-boot `bin/issue.mjs` running a read command from source
// via tsx. Pulling `@cursor/sdk`, Playwright, or `agent-sessions` back onto the
// static CLI graph adds 100+ modules and trips both the denylist and this cap.
const MAX_READ_APP_MODULES = 215;
const MAX_READ_TOTAL_MODULES = 330;

const FORBIDDEN_READ_MODULE_PATTERNS: readonly RegExp[] = [
  /node_modules\/@cursor\/sdk\//,
  /node_modules\/@playwright\//,
  /node_modules\/playwright\//,
  /\/server\/services\/agent-sdk\.ts$/,
  /\/server\/services\/agent-sessions\.ts$/,
  /\/server\/services\/agent-definitions\.ts$/,
  /\/server\/services\/agent-stack/,
  /\/server\/services\/playwright-mcp\.ts$/,
  /\/server\/services\/mockup-story-capture\.ts$/,
  /\/server\/services\/role-runtime\.ts$/,
  /\/server\/services\/delegate-tool\.ts$/,
  /\/server\/services\/conversations\.ts$/,
  /\/server\/services\/conversation-fork\.ts$/,
  /\/server\/services\/conversation-message\.ts$/,
  /\/server\/services\/conversation-stream\.ts$/,
  /\/server\/services\/orphan-run-scrub\.ts$/,
  /\/server\/services\/event-pipeline\.ts$/,
  /\/server\/services\/derive-work-root\.ts$/,
  /\/server\/services\/effort-conclude\.ts$/,
  /\/server\/services\/shape-gate\.ts$/,
  /\/server\/services\/review-tasking\.ts$/,
  /\/server\/services\/review-standards\.ts$/,
  /\/server\/services\/review-outline-check\.ts$/,
  /\/server\/agent-model-slugs-sync\.ts$/,
];

function buildLoadProbeBootUrl(): string {
  const hookSrc = `
import { appendFileSync } from "node:fs";
let logPath;
export function initialize(data) { logPath = data.logPath; }
export async function load(url, context, nextLoad) {
  appendFileSync(logPath, url + "\\n");
  return nextLoad(url, context);
}
`;
  const bootSrc = `
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(${JSON.stringify(hookSrc)}), {
  data: { logPath: process.env.CLI_LOAD_LOG },
});
`;
  return `data:text/javascript,${encodeURIComponent(bootSrc)}`;
}

const loadProbeBootUrl = buildLoadProbeBootUrl();

function spawnCliRecordingLoads(args: string[]): {
  status: number | null;
  stdout: string;
  stderr: string;
  loadedUrls: string[];
  appModules: string[];
} {
  const logPath = join(dir, `.loads-${Math.random().toString(36).slice(2)}.txt`);
  const env = { ...process.env, ISSUES_DIR: dir, CLI_LOAD_LOG: logPath };
  // Omit the catalog-sync skip flag so an accidental eager refresh on a read
  // command against an empty temp store loads agent-sdk and fails this test.
  delete env.ISSUE_TRACKER_SKIP_MODEL_SLUG_SYNC;
  const result = spawnSync(
    process.execPath,
    ["--import", loadProbeBootUrl, binPath, ...args],
    { cwd: dir, env, encoding: "utf8" },
  );
  if (result.error) throw result.error;
  const loadedUrls = [
    ...new Set(
      readFileSync(logPath, "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  const normalizedAppDir = appDir.replaceAll("\\", "/");
  const appModules = loadedUrls.filter(
    (url) =>
      url.includes(`${normalizedAppDir}/`) && !url.includes("/node_modules/"),
  );
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    loadedUrls,
    appModules,
  };
}

function seedReadFixture(): void {
  const now = nextAt();
  writeIssue("p", {
    kind: "project",
    title: "P",
    order: 0,
    createdAt: now,
    updatedAt: now,
  });
  writeRoot("r", "p");
  writeIssue("s", {
    kind: "story",
    title: "S",
    partOf: "r",
    order: 0,
    merged: false,
    createdAt: now,
    updatedAt: now,
  });
  writeIssue("t", {
    kind: "task",
    title: "T",
    partOf: "s",
    order: 0,
    status: "todo",
    createdAt: now,
    updatedAt: now,
  });
}

describe("thin shell cold-boot", () => {
  it("exits 0 for --help", () => {
    const { status } = spawnCliColdBoot(["--help"]);
    expect(status).toBe(0);
  });
});

describe("read command module loads", () => {
  it.each([
    ["list", ["list"]],
    ["tree", ["tree"]],
    ["view", ["view", "t"]],
    ["view --comments", ["view", "s", "--comments"]],
    ["get", ["get", "t", "status"]],
    ["summary", ["summary", "t"]],
  ])(
    "%s loads no agent SDK, Playwright, or agent session services and stays within the module-load bound",
    (_label, args) => {
      seedReadFixture();
      const { status, stderr, loadedUrls, appModules } =
        spawnCliRecordingLoads(args);

      expect(status, stderr).toBe(0);
      const forbidden = loadedUrls.filter((url) =>
        FORBIDDEN_READ_MODULE_PATTERNS.some((pattern) => pattern.test(url)),
      );
      expect(forbidden).toEqual([]);
      expect(appModules.length).toBeLessThanOrEqual(MAX_READ_APP_MODULES);
      expect(loadedUrls.length).toBeLessThanOrEqual(MAX_READ_TOTAL_MODULES);
    },
  );
});
