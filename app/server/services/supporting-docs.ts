import { existsSync, readFileSync, statSync } from "fs";
import { SUPPORTING_DOC_KEYS } from "../issue-constants.js";
import type {
  Issue,
  IssuePatch,
  SupportingDocKey,
  SupportingDocRef,
  SupportingDocs,
} from "../schemas.js";
import { IssueError } from "./errors.js";
import { attachmentPath, listAttachments } from "./attachments.js";
import { resolveUnderWorkspace } from "./workspace.js";

export const WELL_KNOWN_SUPPORTING_DOC_BASENAMES: Record<
  SupportingDocKey,
  string
> = {
  vision: "vision.md",
  codingStandards: "coding-standards.md",
  designSystem: "design-system.md",
  gateRubric: "gate-rubric.md",
  verification: "verification.md",
};

export { isSupportingDocKey } from "../issue-constants.js";

function validateRef(
  projectId: string,
  workspace: string | undefined,
  ref: SupportingDocRef,
): void {
  if (ref.type === "attachment") {
    const names = new Set(listAttachments(projectId).map((a) => a.name));
    if (!names.has(ref.name)) {
      throw new IssueError(
        "validation",
        `supportingDocs attachment "${ref.name}" is not attached on "${projectId}"`,
      );
    }
    return;
  }
  if (!workspace) {
    throw new IssueError(
      "validation",
      "supportingDocs workspace refs require the Project workspace to be set",
    );
  }
  const resolved = resolveUnderWorkspace(workspace, ref.path);
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    throw new IssueError(
      "validation",
      `supportingDocs workspace file does not exist: ${ref.path}`,
    );
  }
}

export function validateSupportingDocs(
  projectId: string,
  workspace: string | undefined,
  docs: SupportingDocs,
): void {
  for (const key of SUPPORTING_DOC_KEYS) {
    const ref = docs[key];
    if (ref) validateRef(projectId, workspace, ref);
  }
}

export function validateSupportingDocsPatch(
  existing: Issue,
  patch: IssuePatch,
): void {
  if (!("supportingDocs" in patch)) return;
  if (existing.kind !== "project") {
    throw new IssueError(
      "validation",
      "supportingDocs is only valid on a project",
    );
  }
  const { supportingDocs } = patch;
  if (supportingDocs === null || supportingDocs === undefined) return;
  validateSupportingDocs(existing.id, existing.workspace, supportingDocs);
}

export function resolveSupportingDocPath(
  projectId: string,
  workspace: string | undefined,
  ref: SupportingDocRef,
): string | undefined {
  if (ref.type === "attachment") {
    return attachmentPath(projectId, ref.name);
  }
  if (!workspace) return undefined;
  return resolveUnderWorkspace(workspace, ref.path);
}

function extractMissionParagraph(content: string): string | undefined {
  const lines = content.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^## Mission\s*$/.test(lines[i]!)) {
      start = i + 1;
      break;
    }
  }
  if (start === -1) return undefined;

  const bodyLines: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^#{1,2} /.test(line)) break;
    bodyLines.push(line);
  }

  const text = bodyLines.join("\n").trim().replace(/\s+/g, " ");
  return text || undefined;
}

type SupportingDocReadResult =
  | { status: "ok"; text: string }
  | { status: "unset" }
  | { status: "unreadable" };

function readSupportingDoc(
  projectId: string,
  workspace: string | undefined,
  docs: SupportingDocs | undefined,
  key: SupportingDocKey,
): SupportingDocReadResult {
  const ref = docs?.[key];
  if (!ref) return { status: "unset" };

  try {
    const path = resolveSupportingDocPath(projectId, workspace, ref);
    if (!path || !existsSync(path) || !statSync(path).isFile()) {
      return { status: "unreadable" };
    }
    return { status: "ok", text: readFileSync(path, "utf8") };
  } catch {
    // Missing or unreadable supporting docs intentionally degrade: summary
    // omits Mission, and session injection emits the single-line notice and proceeds.
    return { status: "unreadable" };
  }
}

/**
 * Render one Project supporting-doc block for fresh-session injection: the
 * heading plus trimmed body when readable, or the single-line absence notice.
 */
export function readSupportingDocBlock(
  projectId: string,
  workspace: string | undefined,
  docs: SupportingDocs | undefined,
  key: SupportingDocKey,
): string {
  const result = readSupportingDoc(projectId, workspace, docs, key);
  if (result.status === "unset") {
    return `Project supporting doc: ${key} is not set for this Project.`;
  }
  if (result.status === "unreadable") {
    return `Project supporting doc: ${key} could not be read.`;
  }
  const body = result.text.trim();
  return body.length > 0
    ? `Project supporting doc: ${key}\n\n${body}`
    : `Project supporting doc: ${key}`;
}

export function readMissionParagraph(
  projectId: string,
  workspace: string | undefined,
  docs: SupportingDocs,
): string | undefined {
  const result = readSupportingDoc(projectId, workspace, docs, "vision");
  return result.status === "ok" ? extractMissionParagraph(result.text) : undefined;
}

export function formatSupportingDocsLine(docs: SupportingDocs): string {
  const parts: string[] = [];
  for (const key of SUPPORTING_DOC_KEYS) {
    const ref = docs[key];
    if (!ref) continue;
    if (ref.type === "attachment") {
      parts.push(`${key}=attachment:${ref.name}`);
    } else {
      parts.push(`${key}=workspace:${ref.path}`);
    }
  }
  return parts.join(", ");
}
