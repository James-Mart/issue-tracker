import { existsSync } from "fs";
import type {
  Issue,
  IssueKind,
  InspirationApps,
  Personas,
  Runtime,
  SupportingDocs,
} from "../schemas.js";
import { KIND_LABEL, kindHas } from "../kind.js";
import type { Effort } from "../schemas/effort.js";
import { attachmentPath, listAttachments } from "./attachments.js";
import { isEffortDirectory, readEffort } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { readAll } from "./issues.js";
import { liveReviewWorktreePath } from "./review-worktree.js";
import { ancestorChain } from "./subtree.js";
import { formatInspirationAppsLine } from "./inspiration-apps.js";
import { formatPersonasLine } from "./personas.js";
import { formatRuntimeLine } from "./runtime.js";
import { formatSecretsLine, listSecretKeys } from "./secret-store.js";
import {
  formatSupportingDocsLine,
  readMissionParagraph,
} from "./supporting-docs.js";

type StoryIssue = Extract<Issue, { kind: "story" }>;

/** Story whose worktree (if any) supplies summary workspace for Story/Task targets. */
function storyForWorkspace(chain: Issue[]): StoryIssue | undefined {
  const target = chain[chain.length - 1];
  if (target.kind === "story") return target;
  if (target.kind === "task") {
    const parent = chain[chain.length - 2];
    return parent?.kind === "story" ? parent : undefined;
  }
  return undefined;
}

/** Worktree when recorded and on disk; otherwise the Project workspace. */
function workspaceFromStory(
  story: StoryIssue | undefined,
  projectWorkspace: string | undefined,
): string | undefined {
  const worktreePath = story?.worktreePath;
  if (worktreePath && existsSync(worktreePath)) return worktreePath;
  return projectWorkspace;
}

/** Review targets require a live review worktree; others use Story worktree or project workspace. */
export function resolveSummaryWorkspace(
  chain: Issue[],
  projectWorkspace: string | undefined,
): string | undefined {
  const target = chain[chain.length - 1];
  if (target.kind === "review") return liveReviewWorktreePath(target);
  if (target.kind === "idea") return projectWorkspace;
  return workspaceFromStory(storyForWorkspace(chain), projectWorkspace);
}

/** Name + size as rendered by show/summary; not full Attachment metadata. */
export interface SummaryAttachment {
  name: string;
  size: number;
}

export interface SummaryNode {
  kind: IssueKind | "effort";
  id: string;
  title: string;
  /** Set when a Task intentionally landed no source-controlled file changes. */
  noDiff?: true;
  /** Present when the issue has one or more attachments. */
  attachments?: SummaryAttachment[];
}

export interface IssueSummary {
  /** Ancestor chain from Project down to the requested issue. */
  nodes: SummaryNode[];
  workspace?: string;
  /** One-line mission paragraph from the vision doc's `## Mission` section. */
  mission?: string;
  supportingDocs?: SupportingDocs;
  runtime?: Runtime;
  /** Secret key names for the Project root (values never included). */
  secretKeys?: string[];
  inspirationApps?: InspirationApps;
  personas?: Personas;
}

/**
 * Agent-oriented lines listing named files. `indent` prefixes every line
 * (e.g. `"  "` under a summary node).
 */
export function formatNamedFilesSection(
  heading: string,
  files: { name: string; size: number; path: string }[],
  indent = "",
): string[] {
  if (files.length === 0) return [];
  return [
    `${indent}${heading}`,
    ...files.map(
      (file) => `${indent}  ${file.name} (${file.size} bytes) — ${file.path}`,
    ),
  ];
}

/**
 * Agent-oriented lines listing attachment names, sizes, and on-disk paths.
 * `indent` prefixes every line (e.g. `"  "` under a summary node).
 */
export function formatAttachmentsSection(
  id: string,
  attachments: SummaryAttachment[],
  indent = "",
): string[] {
  return formatNamedFilesSection(
    "Attachments:",
    attachments.map((att) => ({
      name: att.name,
      size: att.size,
      path: attachmentPath(id, att.name),
    })),
    indent,
  );
}

/**
 * Pure builder: walk `partOf` from `id` and attach structured fields.
 * Accepts any kind; a Branch/Epic/Project stops at that node rather than
 * inventing descendants.
 */
export function buildSummary(
  id: string,
  issues: Issue[],
  attachmentsOf: (
    id: string,
    kind: IssueKind,
  ) => SummaryAttachment[] | undefined = () => undefined,
  missionOf: (
    projectId: string,
    workspace: string | undefined,
    docs: SupportingDocs,
  ) => string | undefined = () => undefined,
): IssueSummary {
  const chain = ancestorChain(id, issues);
  const root = chain[0];
  const projectWorkspace =
    root?.kind === "project" ? root.workspace : undefined;
  const workspace = resolveSummaryWorkspace(chain, projectWorkspace);
  const mission =
    root?.kind === "project" && root.supportingDocs
      ? missionOf(root.id, projectWorkspace, root.supportingDocs)
      : undefined;
  return {
    ...(workspace ? { workspace } : {}),
    ...(mission ? { mission } : {}),
    ...(root?.kind === "project" && root.supportingDocs
      ? { supportingDocs: root.supportingDocs }
      : {}),
    ...(root?.kind === "project" && root.runtime
      ? { runtime: root.runtime }
      : {}),
    ...(root?.kind === "project"
      ? (() => {
          const secretKeys = listSecretKeys(root.id);
          return secretKeys.length > 0 ? { secretKeys } : {};
        })()
      : {}),
    ...(root?.kind === "project" && root.inspirationApps
      ? { inspirationApps: root.inspirationApps }
      : {}),
    ...(root?.kind === "project" && root.personas
      ? { personas: root.personas }
      : {}),
    nodes: chain.map((issue) => {
      const attachments = attachmentsOf(issue.id, issue.kind);
      return {
        kind: issue.kind,
        id: issue.id,
        title: issue.title,
        ...(issue.kind === "task" && issue.noDiff
          ? { noDiff: true as const }
          : {}),
        ...(attachments ? { attachments } : {}),
      };
    }),
  };
}

function loadAttachments(
  id: string,
  kind: IssueKind,
): SummaryAttachment[] | undefined {
  if (!kindHas(kind, "attachments")) return undefined;
  const listed = listAttachments(id);
  if (listed.length === 0) return undefined;
  return listed.map(({ name, size }) => ({ name, size }));
}

function loadMission(
  projectId: string,
  workspace: string | undefined,
  docs: SupportingDocs,
): string | undefined {
  return readMissionParagraph(projectId, workspace, docs);
}

/** An Effort sits directly under its Project and works in the Project workspace. */
function effortSummary(effort: Effort, issues: Issue[]): IssueSummary {
  const project = buildSummary(effort.partOf, issues, loadAttachments, loadMission);
  return {
    ...project,
    nodes: [...project.nodes, { kind: "effort", id: effort.id, title: effort.title }],
  };
}

/** Load the on-disk graph and build a summary for an issue or Effort `id`. */
export function summarize(id: string): IssueSummary {
  const { issues } = readAll();
  if (isEffortDirectory(id)) return effortSummary(readEffort(id), issues);
  return buildSummary(id, issues, loadAttachments, loadMission);
}

/** Agent-oriented plain-text rendering of {@link IssueSummary}. */
export function formatSummary(summary: IssueSummary): string {
  const project = summary.nodes[0];
  if (!project || project.kind !== "project") {
    throw new IssueError("validation", "summary chain missing project root");
  }
  const lines: string[] = [
    `This is an issue in the ${project.title} Project. Here are the details:`,
    "",
  ];
  for (const node of summary.nodes) {
    const label = node.kind === "effort" ? "Effort" : KIND_LABEL[node.kind];
    lines.push(`${label}: ${node.id} — ${node.title}`);
    if (node.kind === "project" && summary.workspace) {
      lines.push(`  Workspace: ${summary.workspace}`);
    }
    if (node.kind === "project" && summary.mission) {
      lines.push(`  Mission: ${summary.mission}`);
    }
    if (node.kind === "project" && summary.supportingDocs) {
      const line = formatSupportingDocsLine(summary.supportingDocs);
      if (line) lines.push(`  supportingDocs: ${line}`);
    }
    if (node.kind === "project" && summary.runtime) {
      const line = formatRuntimeLine(summary.runtime);
      if (line) lines.push(`  runtime: ${line}`);
    }
    if (node.kind === "project" && summary.secretKeys) {
      const line = formatSecretsLine(summary.secretKeys);
      if (line) lines.push(`  secrets: ${line}`);
    }
    if (node.kind === "project" && summary.inspirationApps) {
      const line = formatInspirationAppsLine(summary.inspirationApps);
      if (line) lines.push(`  inspirationApps: ${line}`);
    }
    if (node.kind === "project" && summary.personas) {
      const line = formatPersonasLine(summary.personas);
      if (line) lines.push(`  personas: ${line}`);
    }
    if (node.kind === "task" && node.noDiff) {
      lines.push(`  noDiff: true`);
    }
    if (node.attachments) {
      lines.push(...formatAttachmentsSection(node.id, node.attachments, "  "));
    }
  }
  lines.push("");
  lines.push(
    "For more details, try `issue <kind> view <id>` or `issue tree`.",
  );
  return lines.join("\n");
}
