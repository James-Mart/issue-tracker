import type { MergePolicy } from "../issue-constants.js";
import {
  effortCreateBodySchema,
  effortPatchBodySchema,
  parseEffort,
  type Effort,
  type EffortPlanPatch,
} from "../schemas/effort.js";
import { formatZodError, type ExecutionGate } from "../schemas/issue.js";
import { effortArtifacts, type EffortArtifacts } from "./effort-artifacts.js";
import {
  containedIssueRecords,
  writeContainedArchived,
} from "./effort-contents.js";
import {
  idsOccupyingStore,
  readEffort,
  readIdeaText,
  writeEffort,
  writeIdeaText,
} from "./effort-store.js";
import { IssueError } from "./errors.js";
import { ensureMigrations, readAll, serialize } from "./issues.js";
import { withIssuesStoreLock } from "./issues-store-lock.js";
import { requireProject } from "./require-project.js";
import { uniqueSlug } from "./slug.js";

export type { EffortArtifacts, EffortPlanPatch };

export type CreateEffortInput = {
  projectId: string;
  title: string;
  ideaText?: string;
  decompositionGate?: boolean;
  executionGate?: ExecutionGate;
  codeApprovalRequired?: boolean;
  outOfBand?: boolean;
  mergeBase?: string;
  mergePolicy?: MergePolicy;
};

export type EffortDetail = Effort & {
  ideaText: string;
  artifacts: EffortArtifacts;
};

function parsedEffort(raw: unknown): Effort {
  const parsed = parseEffort(raw);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  return parsed.effort;
}

function detailOf(effort: Effort): EffortDetail {
  return {
    ...effort,
    ideaText: readIdeaText(effort.id),
    artifacts: effortArtifacts(effort.id),
  };
}

export function readEffortDetail(id: string): EffortDetail {
  return withIssuesStoreLock(() => detailOf(readEffort(id)));
}

function draftFromCreate(id: string, title: string, projectId: string, input: CreateEffortInput) {
  const draft: Record<string, unknown> = { id, title, partOf: projectId };
  if (input.decompositionGate !== undefined) draft.decompositionGate = input.decompositionGate;
  if (input.executionGate !== undefined) draft.executionGate = input.executionGate;
  if (input.outOfBand !== undefined) draft.outOfBand = input.outOfBand;
  if (input.codeApprovalRequired === true) draft.codeApprovalRequired = true;
  if (input.mergeBase !== undefined) draft.mergeBase = input.mergeBase;
  if (input.mergePolicy !== undefined) draft.mergePolicy = input.mergePolicy;
  return draft;
}

export function createEffort(input: CreateEffortInput): Promise<{ id: string }> {
  return serialize(() => {
    ensureMigrations();
    const title = input.title?.trim();
    if (!title) throw new IssueError("validation", "title is required");
    const projectId = requireProject(input.projectId);
    const { issues } = readAll();
    const id = uniqueSlug(
      title,
      idsOccupyingStore(issues.map((issue) => issue.id)),
    );
    const effort = parsedEffort(draftFromCreate(id, title, projectId, input));
    // An omitted idea is an empty idea.md. The file is always there; artifacts.idea
    // stays false until the text or idea/ holds something.
    writeEffort(effort, input.ideaText ?? "");
    return { id };
  });
}

function applyPlanPatch(effort: Effort, patch: EffortPlanPatch): Record<string, unknown> {
  const next: Record<string, unknown> = { ...effort };
  if (patch.decompositionGate !== undefined) next.decompositionGate = patch.decompositionGate;
  if (patch.executionGate !== undefined) next.executionGate = patch.executionGate;
  if (patch.outOfBand !== undefined) next.outOfBand = patch.outOfBand;
  if (patch.codeApprovalRequired === true) next.codeApprovalRequired = true;
  if (patch.codeApprovalRequired === false) delete next.codeApprovalRequired;
  if (patch.mergeBase === null) delete next.mergeBase;
  else if (patch.mergeBase !== undefined) next.mergeBase = patch.mergeBase;
  if (patch.mergePolicy === null) delete next.mergePolicy;
  else if (patch.mergePolicy !== undefined) next.mergePolicy = patch.mergePolicy;
  return next;
}

function effortWithPlan(effort: Effort, patch: EffortPlanPatch): Effort {
  return parsedEffort(applyPlanPatch(effort, patch));
}

function commitArchived(effort: Effort, archived: boolean): Effort {
  const records = containedIssueRecords(effort.id);
  const next = parsedEffort({ ...effort, archived });
  writeEffort(next);
  writeContainedArchived(records, archived);
  return next;
}

export function patchEffort(id: string, body: unknown): Promise<EffortDetail> {
  const parsed = effortPatchBodySchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, "invalid effort patch"));
  }
  const { archived, ...plan } = parsed.data;
  const writesPlan = Object.values(plan).some((value) => value !== undefined);
  return serialize(() => {
    let effort = readEffort(id);
    if (writesPlan) effort = effortWithPlan(effort, plan);
    if (archived !== undefined) effort = commitArchived(effort, archived);
    else if (writesPlan) writeEffort(effort);
    return detailOf(effort);
  });
}

export function setEffortPlan(id: string, patch: EffortPlanPatch): Promise<EffortDetail> {
  return patchEffort(id, patch);
}

export function setEffortArchived(id: string, archived: boolean): Promise<EffortDetail> {
  return patchEffort(id, { archived });
}

export function setEffortIdea(id: string, ideaText: string): Promise<{ id: string }> {
  return serialize(() => {
    readEffort(id);
    writeIdeaText(id, ideaText);
    return { id };
  });
}

export function effortCreateInput(body: unknown): CreateEffortInput | undefined {
  if (!body || typeof body !== "object" || (body as { kind?: unknown }).kind !== "effort") {
    return undefined;
  }
  const parsed = effortCreateBodySchema.safeParse(body);
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, "invalid effort"));
  }
  const {
    title,
    partOf,
    description,
    decompositionGate,
    executionGate,
    codeApprovalRequired,
    outOfBand,
    mergeBase,
    mergePolicy,
  } = parsed.data;
  return {
    projectId: partOf,
    title,
    ideaText: description,
    decompositionGate,
    executionGate,
    codeApprovalRequired,
    outOfBand,
    mergeBase,
    mergePolicy,
  };
}


