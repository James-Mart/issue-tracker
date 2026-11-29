import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeWorkRoot } from "./effort-store.test-helpers.js";

const AT = "2026-07-09T14:00:00.000Z";
let dir: string;

function writeIssue(id: string, body: Record<string, unknown>): void {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "issue.json"), JSON.stringify({ id, ...body }));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "issue-tracker-attachments-"));
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", dir);
  writeIssue("p", {
    kind: "project",
    title: "P",
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
  writeWorkRoot(dir, { id: "e", effort: "p-effort", project: "p" });
  writeIssue("b", {
    kind: "story",
    title: "B",
    partOf: "e",
    order: 0,
    createdAt: AT,
    updatedAt: AT,
  });
  writeIssue("c", {
    kind: "task",
    title: "C",
    partOf: "b",
    order: 0,
    status: "todo",
    createdAt: AT,
    updatedAt: AT,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function loadAttachments() {
  return import("./attachments.js");
}

describe("listAttachments / putAttachment / getAttachment / removeAttachment (guards)", () => {
  it("refuses unsafe basenames", async () => {
    const { putAttachment, getAttachment, removeAttachment, replaceAttachment } =
      await loadAttachments();
    const bytes = Buffer.from("x");
    for (const name of ["", "..", ".", "a/b", "a\\b", "a\0b", "../x"]) {
      await expect(putAttachment("c", name, bytes)).rejects.toThrow(/unsafe/i);
      await expect(getAttachment("c", name)).rejects.toThrow(/unsafe/i);
      await expect(removeAttachment("c", name)).rejects.toThrow(/unsafe/i);
      await expect(replaceAttachment("c", name, bytes)).rejects.toThrow(
        /unsafe/i,
      );
    }
  });
});

describe("replaceAttachment", () => {
  it("overwrites at the exact basename and refuses when missing", async () => {
    const { putAttachment, replaceAttachment, getAttachment } =
      await loadAttachments();
    await putAttachment("c", "doc.md", Buffer.from("v1"));
    const replaced = await replaceAttachment("c", "doc.md", Buffer.from("v2"));
    expect(replaced.name).toBe("doc.md");
    expect(replaced.size).toBe(2);
    const { bytes } = await getAttachment("c", "doc.md");
    expect(bytes.toString()).toBe("v2");

    await expect(
      replaceAttachment("c", "missing.md", Buffer.from("x")),
    ).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
