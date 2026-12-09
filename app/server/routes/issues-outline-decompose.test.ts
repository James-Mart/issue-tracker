import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import type { Server } from "http";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentSessions } from "../services/agent-sessions.js";
import { writeEffortRecord } from "../services/effort-store.test-helpers.js";
import { seedBuiltInPinCatalog } from "../services/model-pins.test-helpers.js";
import { fakeLauncherSessions } from "../services/queue-launcher.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";

let rootDir: string;
let issuesDir: string;
let server: Server;
let baseUrl: string;
let sessions: AgentSessions;

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(issuesDir, id), { recursive: true });
  writeFileSync(
    join(issuesDir, id, "issue.json"),
    JSON.stringify({ id, ...body }),
  );
}

/** Effort `spec` at outline version 3 with the given plan settings. */
function writeSpec(settings: Record<string, unknown> = {}): void {
  writeEffortRecord(issuesDir, { id: "spec", partOf: "p", title: "Feature", ...settings });
  mkdirSync(join(issuesDir, "spec", "outline"), { recursive: true });
  writeFileSync(join(issuesDir, "spec", "outline", "3.md"), "saved\n");
}

async function postDecompose(
  id: string,
  body: unknown,
): Promise<Response> {
  return fetch(`${baseUrl}/api/issues/${id}/outline/decompose`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function expectDecomposeTranscript(
  metaId: string,
  expected: Parameters<
    typeof import("../../src/features/issues/lib/outline-planning-launch.js").outlineDecomposerSessionMessage
  >[0],
): Promise<void> {
  const { transcriptPathOf } = await import(
    "../services/conversation-transcript-seq.js"
  );
  const { outlineDecomposerSessionMessage } = await import(
    "../../src/features/issues/lib/outline-planning-launch.js"
  );
  const line = readFileSync(transcriptPathOf(metaId), "utf8").trim();
  expect(JSON.parse(line).text).toBe(outlineDecomposerSessionMessage(expected));
}

beforeEach(async () => {
  rootDir = mkdtempSync(join(tmpdir(), "issue-tracker-outline-decompose-"));
  issuesDir = join(rootDir, "issues");
  mkdirSync(issuesDir, { recursive: true });
  seedBuiltInPinCatalog(issuesDir);
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", issuesDir);

  writeIssue("p", {
    kind: "project",
    title: "P",
    workspace: "/tmp/repo",
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
  writeSpec();

  sessions = fakeLauncherSessions().sessions;
  const { createApp } = await import("../app.js");
  const app = createApp(sessions);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("expected TCP listen address");
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  rmSync(rootDir, { recursive: true, force: true });
});

describe("POST /api/issues/:id/outline/decompose", () => {
  it("reads the stored execution gate and refuses it and the merge policy in the body", async () => {
    writeSpec({ executionGate: true, codeApprovalRequired: false, mergePolicy: "manual" });

    const refused = await postDecompose("spec", { executionGate: "off" });
    expect(refused.status).toBe(400);
    const refusedPolicy = await postDecompose("spec", {
      mergePolicy: "manual",
    });
    expect(refusedPolicy.status).toBe(400);

    const res = await postDecompose("spec", {});
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      id: string;
      title: string;
      model: string;
    };
    const { decomposerModels } = await import("../services/decomposer-models.js");
    const expectedModel = decomposerModels().primary;
    expect(body).toMatchObject({
      title: "Decompose Feature",
      model: expectedModel,
    });

    const { listConversations } = await import("../services/conversations.js");
    const [meta] = listConversations();
    expect(meta).toMatchObject({
      id: body.id,
      issueId: "spec",
      channel: "decomposition",
      role: "issue-tracker-decomposer",
      outlineRole: "decomposer",
      model: expectedModel,
      title: "Decompose Feature",
    });
    await expectDecomposeTranscript(meta!.id, {
      effortId: "spec",
      version: 3,
      rootId: "spec-1-opus",
      shapeGate: "off",
      slot: "primary",
      executionGate: "on",
    });
  });

  it("resolves auto from codeApprovalRequired", async () => {
    writeSpec({ executionGate: "auto", codeApprovalRequired: true });

    const res = await postDecompose("spec", {});
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string };
    const { listConversations } = await import("../services/conversations.js");
    const [meta] = listConversations();
    expect(meta?.id).toBe(body.id);
    await expectDecomposeTranscript(meta!.id, {
      effortId: "spec",
      version: 3,
      rootId: "spec-1-opus",
      shapeGate: "off",
      slot: "primary",
      executionGate: "on",
    });
  });
});
