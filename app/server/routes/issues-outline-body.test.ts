import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import type { Server } from "http";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeEffortRecord } from "../services/effort-store.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";

let dir: string;
let server: Server;
let baseUrl: string;

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

/** Effort `id` holding one saved outline file per entry of `versions`. */
function writeOutlinedEffort(id: string, versions: Record<number, string>): void {
  writeEffortRecord(dir, { id, partOf: "p" });
  mkdirSync(join(dir, id, "outline"), { recursive: true });
  for (const [version, body] of Object.entries(versions)) {
    writeFileSync(join(dir, id, "outline", `${version}.md`), body);
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-outline-body-"));
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);

  writeIssue("p", {
    kind: "project",
    title: "P",
    workspace: "/repo/root",
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
  writeOutlinedEffort("spec", { 1: "alpha\n", 2: "beta\n" });

  const { createApp } = await import("../app.js");
  const app = createApp();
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
  rmSync(dir, { recursive: true, force: true });
});

describe("outline body HTTP API", () => {
  it("serves each saved outline version of an Effort", async () => {
    const first = await fetch(`${baseUrl}/api/issues/spec/outline/body?version=1`);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ version: 1, body: "alpha\n" });
    const latest = await fetch(`${baseUrl}/api/issues/spec/outline/body?version=2`);
    expect(latest.status).toBe(200);
    expect(await latest.json()).toEqual({ version: 2, body: "beta\n" });
  });
});
