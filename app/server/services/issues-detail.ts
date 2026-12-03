import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { readDiscriminator } from "../discriminator.js";
import type { Issue, IssueDetail } from "../schemas.js";
import { issueDir, issueJsonPath } from "./issues-file.js";
import { toIssueRecord } from "./task-model-source.js";

export function descriptionPath(id: string): string {
  return join(issueDir(id), "description.md");
}

export function readDescription(id: string): string {
  const path = descriptionPath(id);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function onDiskHasUnknownKeys(issue: Issue): boolean {
  const path = issueJsonPath(issue.id);
  if (!existsSync(path)) return false;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return false;
  }
  if (!raw || typeof raw !== "object") return false;
  const known = new Set(Object.keys(issue));
  return Object.keys(raw as Record<string, unknown>).some((key) => !known.has(key));
}

export function versionOf(jsonText: string, description: string): string {
  return createHash("sha1")
    .update(jsonText)
    .update("\0")
    .update(description)
    .digest("hex");
}

export function toIssueDetail(
  issue: Issue,
  jsonText: string,
  description: string,
): IssueDetail {
  const record =
    issue.kind === "task" ? toIssueRecord(issue, readDiscriminator().implement) : issue;
  return {
    ...record,
    description,
    version: versionOf(jsonText, description),
  };
}
