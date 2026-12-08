import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, vi } from "vitest";
import { writeEffortRecord } from "./effort-store.test-helpers.js";
import { seedBuiltInPinCatalog } from "./model-pins.test-helpers.js";

export const AT = "2026-07-09T14:00:00.000Z";

let root: string;
let issuesDir: string;

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(issuesDir, id), { recursive: true });
  writeFileSync(
    join(issuesDir, id, "issue.json"),
    JSON.stringify({ id, ...body }),
  );
}

/** Temp issues store: Project `platform` holding Effort `capture`. */
export function useConversationFixtures(): void {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "issue-tracker-conversations-"));
    issuesDir = join(root, "issues");
    mkdirSync(issuesDir, { recursive: true });
    seedBuiltInPinCatalog(issuesDir);
    vi.resetModules();
    vi.stubEnv("ISSUES_DIR", issuesDir);
    writeIssue("platform", {
      kind: "project",
      title: "Platform",
      createdAt: AT,
      updatedAt: AT,
    });
    writeEffortRecord(issuesDir, { id: "capture", partOf: "platform", title: "Capture" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });
}

export async function loadService() {
  return import("./conversations.js");
}

export async function loadConfig() {
  return import("../config.js");
}
