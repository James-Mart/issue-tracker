import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { writeEffortRecord } from "./effort-store.test-helpers.js";
import { writeReplayScratch, writeStoredIssue } from "./outline-replay-fixtures.js";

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
  root = mkdtempSync(join(tmpdir(), "issue-tracker-outline-replay-"));
  issuesDir = join(root, "issues");
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", issuesDir);
  writeIssue("p", { kind: "project", title: "P", order: 0, createdAt: AT, updatedAt: AT });
  writeEffortRecord(issuesDir, { id: EFFORT, partOf: "p" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

/** Mockup file names the Effort's outline holds, sorted. */
async function outlineFileNames(): Promise<string[]> {
  const { outlineMockupFilesDir } = await import("./outline-artifact-paths.js");
  return readdirSync(outlineMockupFilesDir(EFFORT)).sort();
}

async function outlineFile(name: string): Promise<Buffer> {
  const { outlineMockupFilePath } = await import("./outline-artifact-paths.js");
  return readFileSync(outlineMockupFilePath(EFFORT, name));
}

it("restores an Effort's bundles into its replay tree with harness paths rebased from the source tree", async () => {
  const { replaceOutlineAttachment } = await import("./attachments.js");
  const { packReplayBundle } = await import("./replay-bundle.js");
  const { restoreOutlineTree } = await import("./outline-replay-tree.js");
  const { replayTreeDir } = await import("./outline-mockup-store.js");
  const scratch = join(root, "scratch");
  writeScratch(scratch, ["a", "b"]);
  for (const directionId of ["a", "b"]) {
    await replaceOutlineAttachment(
      EFFORT,
      `mockup-${directionId}.tar.gz`,
      packReplayBundle(scratch, directionId),
    );
  }
  const tree = replayTreeDir(EFFORT);
  mkdirSync(join(tree, "draft-c"), { recursive: true });
  writeFileSync(join(tree, "draft-c", "keep.txt"), "kept");

  expect(await restoreOutlineTree(EFFORT)).toEqual({ directionIds: ["a", "b"] });

  const harness = JSON.parse(readFileSync(join(tree, "harness.json"), "utf8"));
  expect(harness.storiesGlobs).toEqual([
    join(tree, "a", "**/*.stories.tsx"),
    join(tree, "b", "**/*.stories.tsx"),
  ]);
  expect(harness.viteConfigPath).toBe(join(tree, "vite.mockup.ts"));
  expect(harness.aliases).toEqual({ "@scratch": join(root, "target-src") });
  expect(harness.targetRoot).toBe(root);
  expect(JSON.stringify(harness)).not.toContain(scratch);
  expect(readFileSync(join(tree, "b", "parts", "fixture.ts"), "utf8")).toContain('"b"');
  expect(existsSync(join(tree, "vite.mockup.ts"))).toBe(true);
  expect(readFileSync(join(tree, "draft-c", "keep.txt"), "utf8")).toBe("kept");
  expect(existsSync(join(tree, "package-lock.json"))).toBe(true);
});

it("drops one direction's bundle and stories and leaves the shared tree and the other direction", async () => {
  const { replaceOutlineAttachment } = await import("./attachments.js");
  const { authorWorkspace, dropOutlineDirection } = await import("./outline-replay-tree.js");
  const { outlineMockupsRoot, replayTreeDir, writeAuthorRunState } = await import(
    "./outline-mockup-store.js"
  );
  mkdirSync(join(root, "conversations", "conv"), { recursive: true });
  writeFileSync(join(root, "conversations", "conv", "meta.json"), "{}\n");
  const tree = replayTreeDir(EFFORT);
  writeScratch(tree, ["a", "b"]);
  mkdirSync(join(tree, "node_modules"), { recursive: true });
  writeFileSync(join(tree, "node_modules", "keep.txt"), "installed");
  const harness = readFileSync(join(tree, "harness.json"), "utf8");
  const manifest = readFileSync(join(tree, "package.json"), "utf8");
  mkdirSync(join(outlineMockupsRoot(EFFORT), "storybook"), { recursive: true });
  writeFileSync(join(outlineMockupsRoot(EFFORT), "storybook", "marker.txt"), "live");
  writeAuthorRunState(EFFORT, "running");
  await replaceOutlineAttachment(EFFORT, "mockup-a.tar.gz", Buffer.from("bundle-a"));
  await replaceOutlineAttachment(EFFORT, "mockup-b.tar.gz", Buffer.from("bundle-b"));
  await replaceOutlineAttachment(EFFORT, "mockup-a.backup.tar.gz", Buffer.from("backup-a"));

  await dropOutlineDirection(EFFORT, "a");

  expect(await outlineFileNames()).toEqual(["mockup-a.backup.tar.gz", "mockup-b.tar.gz"]);
  expect(existsSync(join(tree, "a"))).toBe(false);
  expect(readFileSync(join(tree, "b", "parts", "fixture.ts"), "utf8")).toContain('"b"');
  expect(readFileSync(join(tree, "harness.json"), "utf8")).toBe(harness);
  expect(readFileSync(join(tree, "package.json"), "utf8")).toBe(manifest);
  expect(readFileSync(join(tree, "node_modules", "keep.txt"), "utf8")).toBe("installed");
  expect(readFileSync(join(outlineMockupsRoot(EFFORT), "storybook", "marker.txt"), "utf8")).toBe(
    "live",
  );
  expect(authorWorkspace(EFFORT, "conv")).toBe(tree);
});

it("keeps an unpublished draft's overwritten bundles reversible", async () => {
  const { replaceOutlineAttachment } = await import("./attachments.js");
  const { writeOutlineDraft } = await import("./outline-draft-store.js");
  const { packOutlineTree } = await import("./outline-replay-tree.js");
  const { replayTreeDir } = await import("./outline-mockup-store.js");
  const tree = replayTreeDir(EFFORT);
  writeScratch(tree, ["a", "c"]);
  await replaceOutlineAttachment(EFFORT, "mockup-a.tar.gz", Buffer.from("old-a"));
  await replaceOutlineAttachment(EFFORT, "mockup-c.tar.gz", Buffer.from("idea-c"));

  writeOutlineDraft(EFFORT, {
    body: "draft\n",
    review: "review",
    submission: "submission",
  });

  expect(await outlineFile("mockup-c.tar.gz")).toEqual(Buffer.from("idea-c"));

  expect(await packOutlineTree(EFFORT)).toEqual({ directionIds: ["a", "c"] });
  expect(await outlineFile("mockup-a.backup.tar.gz")).toEqual(Buffer.from("old-a"));
  expect(await outlineFile("mockup-c.backup.tar.gz")).toEqual(Buffer.from("idea-c"));

  writeFileSync(
    join(tree, "a", "a.stories.tsx"),
    `export default { title: "a/Screen" };\nexport const Changed = {};\n`,
  );
  await packOutlineTree(EFFORT);

  expect(await outlineFile("mockup-a.backup.tar.gz")).toEqual(Buffer.from("old-a"));
  expect(await outlineFile("mockup-c.backup.tar.gz")).toEqual(Buffer.from("idea-c"));
});
