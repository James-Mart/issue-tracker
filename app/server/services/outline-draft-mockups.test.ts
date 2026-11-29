import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { writeEffortRecord } from "./effort-store.test-helpers.js";
import { writeReplayScratch, writeStoredIssue } from "./outline-replay-fixtures.js";

const captures = vi.hoisted(() => ({
  captureOutlineDirections: vi.fn(),
}));

vi.mock("./outline-captures.js", () => captures);

const AT = "2026-07-09T14:00:00.000Z";
const EFFORT = "spec";
let root: string;
let issuesDir: string;

function writeIssue(id: string, body: Record<string, unknown>): void {
  writeStoredIssue(issuesDir, id, body);
}

function writeScratch(scratch: string, directions: string[]): void {
  writeReplayScratch(root, scratch, directions);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "issue-tracker-outline-draft-mockups-"));
  issuesDir = join(root, "issues");
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", issuesDir);
  captures.captureOutlineDirections.mockReset();
  writeIssue("p", { kind: "project", title: "P", order: 0, createdAt: AT, updatedAt: AT });
  writeEffortRecord(issuesDir, { id: EFFORT, partOf: "p", title: "Spec" });
  mkdirSync(join(issuesDir, EFFORT, "outline"), { recursive: true });
  writeFileSync(join(issuesDir, EFFORT, "outline", "1.md"), "# Spec\n");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

async function seedPackedDraft(): Promise<void> {
  const { replaceOutlineAttachment } = await import("./attachments.js");
  const { writeOutlineDraft } = await import("./outline-draft-store.js");
  const { packOutlineTree } = await import("./outline-replay-tree.js");
  const { replayTreeDir } = await import("./outline-mockup-store.js");
  writeScratch(replayTreeDir(EFFORT), ["a", "c"]);
  await replaceOutlineAttachment(EFFORT, "mockup-a.tar.gz", Buffer.from("old-a"));
  await replaceOutlineAttachment(EFFORT, "mockup-c.tar.gz", Buffer.from("idea-c"));
  writeOutlineDraft(EFFORT, {
    body: "draft\n",
    review: "review",
    submission: "submission",
  });
  await packOutlineTree(EFFORT);
}

async function outlineFile(name: string): Promise<Buffer> {
  const { outlineMockupFilePath } = await import("./outline-artifact-paths.js");
  return readFileSync(outlineMockupFilePath(EFFORT, name));
}

it("publishing keeps rewritten bundles, drops backups, and stores held captures", async () => {
  const { outlineMockupFilesDir } = await import("./outline-artifact-paths.js");
  const { saveOutlineDraftVersion } = await import("./outline-draft.js");
  const { readOutlineDraft } = await import("./outline-draft-store.js");
  const { liveReplayDirectionIds } = await import("./outline-attachments.js");
  const { outlineCapturesDir } = await import("./outline-mockup-store.js");
  await seedPackedDraft();
  const packedA = await outlineFile("mockup-a.tar.gz");
  captures.captureOutlineDirections.mockImplementation(async (id: string) => {
    const dir = outlineCapturesDir(id);
    mkdirSync(dir, { recursive: true });
    const phone = join(dir, "mockup-a-screen-phone.png");
    const desktop = join(dir, "mockup-c-screen-desktop.png");
    writeFileSync(phone, Buffer.from("phone"));
    writeFileSync(desktop, Buffer.from("desktop"));
    return [
      { directionId: "a", stateSlug: "screen", viewport: "phone", pngPath: phone },
      { directionId: "c", stateSlug: "screen", viewport: "desktop", pngPath: desktop },
    ];
  });

  await saveOutlineDraftVersion(EFFORT);

  expect(captures.captureOutlineDirections).toHaveBeenCalledWith(EFFORT, { fromPack: true });
  const names = readdirSync(outlineMockupFilesDir(EFFORT));
  expect(await outlineFile("mockup-a.tar.gz")).toEqual(packedA);
  expect(names).toContain("mockup-c.tar.gz");
  expect(names).not.toContain("mockup-a.backup.tar.gz");
  expect(await outlineFile("mockup-a-screen-phone.png")).toEqual(Buffer.from("phone"));
  expect(await outlineFile("mockup-c-screen-desktop.png")).toEqual(Buffer.from("desktop"));
  expect(liveReplayDirectionIds(EFFORT).sort()).toEqual(["a", "c"]);
  expect(readOutlineDraft(EFFORT)).toBeUndefined();
});
