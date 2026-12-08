import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeLauncherSessions } from "./queue-launcher.test-helpers.js";
import { seedBuiltInPinCatalog } from "./model-pins.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";

let rootDir: string;
let issuesDir: string;

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), "issue-tracker-placement-"));
  issuesDir = join(rootDir, "issues");
  mkdirSync(join(issuesDir, "p"), { recursive: true });
  seedBuiltInPinCatalog(issuesDir);
  writeFileSync(
    join(issuesDir, "p", "issue.json"),
    JSON.stringify({
      id: "p",
      kind: "project",
      title: "P",
      workspace: "/tmp/repo",
      order: 0,
      createdAt: AT,
      updatedAt: AT,
    }),
  );
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", issuesDir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(rootDir, { recursive: true, force: true });
});

async function load() {
  const chain = await import("./placement-chain.js");
  const placement = await import("./effort-placement.js");
  const issues = await import("./issues.js");
  const efforts = await import("./efforts.js");
  const effortStore = await import("./effort-store.js");
  const outline = await import("./effort-outline.js");
  const { apply } = await import("./apply.js");
  const conversations = await import("./conversations.js");
  const launch = await import("../../src/features/issues/lib/outline-planning-launch.js");
  const transcript = await import("./conversation-transcript-seq.js");
  const fake = fakeLauncherSessions();
  const sessions = { ...fake.sessions, isBusy: () => false };
  return {
    ...chain,
    ...placement,
    ...issues,
    ...efforts,
    ...effortStore,
    ...outline,
    apply,
    ...conversations,
    ...launch,
    ...transcript,
    sessions,
  };
}

/** An Effort at outline v2 whose one work root covers v1. */
async function behindRoot(loaded: Awaited<ReturnType<typeof load>>): Promise<string> {
  const { id } = await loaded.createEffort({
    projectId: "p",
    title: "Feature",
    executionGate: false,
    codeApprovalRequired: false,
  });
  await loaded.saveOutline(id, "version one\n");
  await loaded.apply({
    project: "p",
    effort: id,
    root: { id: "root", children: [{ kind: "story", id: "s", title: "S" }] },
  });
  await loaded.saveOutline(id, "version two\n");
  return id;
}

/** The launcher pass's start of every chain step left waiting. */
async function startWaitingSteps(loaded: Awaited<ReturnType<typeof load>>): Promise<void> {
  const { drainPlacementSteps, waitingPlacements, readableEfforts, sessions } = loaded;
  await drainPlacementSteps(waitingPlacements(readableEfforts()), sessions);
}

describe("classifyPlacementRun", () => {
  it("runs polish after the reconciler and releases when polish finishes", async () => {
    const loaded = await load();
    const {
      placeOutline,
      classifyPlacementRun,
      listConversations,
      readConversationMeta,
      transcriptPathOf,
      outlinePolishSessionMessage,
      readEffort,
      saveOutline,
      read,
      list,
      sessions,
    } = loaded;
    const effortId = await behindRoot(loaded);
    const { sessionId } = await placeOutline(
      effortId,
      "root",
      { action: "reconcile" },
      sessions,
    );
    await saveOutline(effortId, "version three\n");
    expect(readEffort(effortId).placementChain).toMatchObject({
      version: 2,
      step: "reconciler",
    });

    expect(
      await classifyPlacementRun(sessionId, { status: "finished" }),
    ).toBe(true);
    expect(readEffort(effortId).placementChain).toMatchObject({
      step: "polish",
      version: 2,
    });
    await startWaitingSteps(loaded);
    const polish = listConversations().find((meta) => meta.outlineRole === "polish");
    expect(polish).toBeDefined();
    expect(readConversationMeta(polish!.id).issueId).toBe(effortId);
    const line = readFileSync(transcriptPathOf(polish!.id), "utf8").trim();
    expect(JSON.parse(line).text).toBe(
      outlinePolishSessionMessage({ effortId, rootId: "root", from: 1, version: 2 }),
    );

    expect(
      await classifyPlacementRun(polish!.id, { status: "finished" }),
    ).toBe(true);
    expect(readEffort(effortId).placementChain).toBeUndefined();
    const root = read("root");
    expect(root.kind === "root" && root.releasedAt).toEqual(expect.any(String));
    expect(list().derived.root?.behind).toBe(true);
  });

  it("releases with the Effort's gate settings as they stand when polish finishes", async () => {
    const loaded = await load();
    const {
      placeOutline,
      classifyPlacementRun,
      listConversations,
      patchEffort,
      update,
      read,
      sessions,
    } = loaded;
    await update("p", { mergePolicy: "merge" });
    const effortId = await behindRoot(loaded);
    const { sessionId } = await placeOutline(
      effortId,
      "root",
      { action: "reconcile" },
      sessions,
    );
    await patchEffort(effortId, { executionGate: true, codeApprovalRequired: true });

    expect(
      await classifyPlacementRun(sessionId, { status: "finished" }),
    ).toBe(true);
    await startWaitingSteps(loaded);
    const polish = listConversations().find((meta) => meta.outlineRole === "polish");
    expect(polish).toBeDefined();
    expect(
      await classifyPlacementRun(polish!.id, { status: "finished" }),
    ).toBe(true);

    const root = read("root");
    expect(root).toMatchObject({ kind: "root", mergePolicy: "manual" });
    expect(root.kind === "root" && root.releasedAt).toEqual(expect.any(String));
    expect(root.kind === "root" && root.workQueuedAt).toBeUndefined();
  });
});
