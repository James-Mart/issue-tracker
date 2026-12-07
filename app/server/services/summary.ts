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
import { reviewCheckoutPath } from "./review-worktree.js";
import { locateIssue } from "./issues-file.js";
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

/**
 * A review uses its own checkout when that directory is present, and otherwise
 * its Story's worktree or the Project workspace. Other targets use the Story
 * worktree or the Project workspace.
 */
export function resolveSummaryWorkspace(
  chain: Issue[],
  projectWorkspace: string | undefined,
  issues: readonly Issue[] = chain,
): string | undefined {
  const target = chain[chain.length - 1];
  if (target?.kind === "review") {
    return reviewCheckoutPath(target, issues) ?? projectWorkspace;
  }
  return workspaceFromStory(storyForWorkspace(chain), projectWorkspace);
}

/** Name + size as rendered by show/summary; not full Attachment metadata. */
export interface SummaryAttachment {
  name: string;
  size: number;
}

/** An issue named on a summary line. Title is omitted when the id is not in the graph. */
export interface SummaryIssueName {
  id: string;
  title?: string;
}

export interface SummaryNode {
  kind: IssueKind | "effort";
  id: string;
  title: string;
  /** Set when a Task intentionally landed no source-controlled file changes. */
  noDiff?: true;
  /** Set on a derived work root: the work root it was derived from. */
  source?: SummaryIssueName;
  /** Set on a copied Story: the Story it was copied from. */
  copiedFrom?: SummaryIssueName;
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

const SUMMARY_LINEAGE_FIELDS = [
  {
    key: "source",
    label: "Source",
    refIdOf: (issue: Issue) => (issue.kind === "root" ? issue.source : undefined),
  },
  {
    key: "copiedFrom",
    label: "Copied from",
    refIdOf: (issue: Issue) =>
      issue.kind === "story" ? issue.copiedFrom : undefined,
  },
] as const;

/** Id plus title when `refId` is in `issuesById`; id alone when it is not. */
function nameForSummary(
  refId: string,
  issuesById: ReadonlyMap<string, Issue>,
): SummaryIssueName {
  const found = issuesById.get(refId);
  return found ? { id: found.id, title: found.title } : { id: refId };
}

function summaryLineageForIssue(
  issue: Issue,
  issuesById: ReadonlyMap<string, Issue>,
): Pick<SummaryNode, "source" | "copiedFrom"> {
  const lineage: Pick<SummaryNode, "source" | "copiedFrom"> = {};
  for (const field of SUMMARY_LINEAGE_FIELDS) {
    const refId = field.refIdOf(issue);
    if (refId) {
      lineage[field.key] = nameForSummary(refId, issuesById);
    }
  }
  return lineage;
}

/**
 * Walk `partOf` from `id`. A review is placed under its Story, so the chain
 * is that Story's chain plus the review.
 */
function chainForSummary(id: string, issues: Issue[]): Issue[] {
  const target = issues.find((issue) => issue.id === id);
  if (target?.kind === "review" && target.story) {
    return [...ancestorChain(target.story, issues), target];
  }
  return ancestorChain(id, issues);
}

/**
 * Pure builder: walk `partOf` from `id` and attach structured fields.
 * Accepts any kind; a work root or Project stops at that node rather than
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
  const chain = chainForSummary(id, issues);
  const issuesById = new Map(issues.map((issue) => [issue.id, issue]));
  const root = chain[0];
  const projectWorkspace =
    root?.kind === "project" ? root.workspace : undefined;
  const workspace = resolveSummaryWorkspace(chain, projectWorkspace, issues);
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
        ...summaryLineageForIssue(issue, issuesById),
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
  const summary = buildSummary(id, issues, loadAttachments, loadMission);
  return insertReviewEffort(summary, id, issues);
}

function insertReviewEffort(
  summary: IssueSummary,
  id: string,
  issues: Issue[],
): IssueSummary {
  const review = issues.find((issue) => issue.id === id);
  if (review?.kind !== "review" || !review.story) return summary;
  const effortId = locateIssue(review.story)?.effortId;
  if (!effortId) return summary;
  const effort = readEffort(effortId);
  const [project, ...rest] = summary.nodes;
  if (!project || project.kind !== "project") return summary;
  return {
    ...summary,
    nodes: [project, { kind: "effort", id: effort.id, title: effort.title }, ...rest],
  };
}

/** Summary's `id — title` name. Title is omitted when absent. */
function formatIdTitle(id: string, title?: string): string {
  return title !== undefined ? `${id} — ${title}` : id;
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
    lines.push(`${label}: ${formatIdTitle(node.id, node.title)}`);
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
    for (const { key, label: refLabel } of SUMMARY_LINEAGE_FIELDS) {
      const ref = node[key];
      if (ref) {
        lines.push(`  ${refLabel}: ${formatIdTitle(ref.id, ref.title)}`);
      }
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
