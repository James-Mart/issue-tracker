import { assertWritablePin } from "./model-pins.js";
import type { MergePolicy } from "../issue-constants.js";
import {
  effortCreateBodySchema,
  effortPatchBodySchema,
  parseEffort,
  type Effort,
  type EffortPatchBody,
  type EffortPlanPatch,
} from "../schemas/effort.js";
import type { Issue } from "../schemas.js";
import { formatZodError, type ExecutionGate } from "../schemas/issue.js";
import type { EffortLifecycle } from "../../src/features/issues/lib/effort-lifecycle.js";
import type { BusyLookup } from "./conversations.js";
import { effortArtifacts, type EffortArtifacts } from "./effort-artifacts.js";
import { effortLifecycleOn } from "./effort-lifecycle-facts.js";
import { loadEffortBoard } from "./effort-board.js";
import {
  effortOutlineSummary,
  outlineVersionExists,
  type EffortOutline,
} from "./effort-outline.js";
import { readOutlineDraft } from "./outline-draft-store.js";
import type { OutlinePendingDraft } from "../schemas/issue.js";
import {
  containedIssueRecords,
  writeContainedArchived,
} from "./effort-contents.js";
import {
  idsOccupyingStore,
  readEffort,
  readIdeaText,
  readNotesText,
  writeEffort,
  writeIdeaText,
  writeNotesText,
} from "./effort-store.js";
import { IssueError } from "./errors.js";
import { ensureMigrations, readAll, serialize } from "./issues.js";
import { withIssuesStoreLock } from "./issues-store-lock.js";
import { requireProject } from "./require-project.js";
import { uniqueSlug } from "./slug.js";

export type { EffortArtifacts, EffortOutline, EffortPatchBody, EffortPlanPatch };

export type CreateEffortInput = {
  projectId: string;
  title: string;
  ideaText?: string;
  stakeholder?: string;
  decompositionGate?: boolean;
  executionGate?: ExecutionGate;
  codeApprovalRequired?: boolean;
  outOfBand?: boolean;
  mergeBase?: string;
  mergePolicy?: MergePolicy;
};

/** Read model for an Effort. `kind` is not stored on `effort.json`. */
export type EffortDetail = Effort & {
  kind: "effort";
  ideaText: string;
  notesText: string;
  artifacts: EffortArtifacts;
  /** Latest saved outline. Absent until version 1 exists. */
  outline?: EffortOutline;
  /** Set while an outline check owns an outline draft that is not yet a version. */
  pendingDraft?: OutlinePendingDraft;
  lifecycle: EffortLifecycle;
};

export function parsedEffort(raw: unknown): Effort {
  const parsed = parseEffort(raw);
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  return parsed.effort;
}

function detailOf(effort: Effort, sessions?: BusyLookup): EffortDetail {
  const outline = effortOutlineSummary(effort.id);
  const pendingDraft = readOutlineDraft(effort.id);
  return {
    ...effort,
    kind: "effort",
    ideaText: readIdeaText(effort.id),
    notesText: readNotesText(effort.id),
    artifacts: effortArtifacts(effort.id),
    ...(outline !== undefined ? { outline } : {}),
    ...(pendingDraft !== undefined ? { pendingDraft } : {}),
    lifecycle: effortLifecycleOn(effort, loadEffortBoard(), undefined, sessions),
  };
}

export function readEffortDetail(id: string, sessions?: BusyLookup): EffortDetail {
  return withIssuesStoreLock(() => detailOf(readEffort(id), sessions), "read");
}

function draftFromCreate(id: string, title: string, projectId: string, input: CreateEffortInput) {
  const draft: Record<string, unknown> = { id, title, partOf: projectId };
  if (input.stakeholder !== undefined) draft.stakeholder = input.stakeholder;
  if (input.decompositionGate !== undefined) draft.decompositionGate = input.decompositionGate;
  if (input.executionGate !== undefined) draft.executionGate = input.executionGate;
  if (input.outOfBand !== undefined) draft.outOfBand = input.outOfBand;
  if (input.codeApprovalRequired === true) draft.codeApprovalRequired = true;
  if (input.mergeBase !== undefined) draft.mergeBase = input.mergeBase;
  if (input.mergePolicy !== undefined) draft.mergePolicy = input.mergePolicy;
  return draft;
}

/** Auto-plan grills the idea, so an Effort with no idea text is not queued. */
function queuesPlanOnCreate(issues: Issue[], projectId: string, input: CreateEffortInput): boolean {
  const project = issues.find((issue) => issue.id === projectId);
  return (
    project?.kind === "project" &&
    project.autonomous === true &&
    input.stakeholder !== undefined &&
    Boolean(input.ideaText?.trim())
  );
}

export function createEffort(input: CreateEffortInput): Promise<{ id: string }> {
  if (input.stakeholder !== undefined) assertWritablePin(input.stakeholder);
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
    const draft = draftFromCreate(id, title, projectId, input);
    if (queuesPlanOnCreate(issues, projectId, input)) {
      draft.planQueuedAt = new Date().toISOString();
    }
    const effort = parsedEffort(draft);
    // An omitted idea is an empty idea.md. The file is always there; artifacts.idea
    // stays false until the text or idea/ holds something.
    writeEffort(effort, input.ideaText ?? "");
    return { id };
  });
}

type EffortStoredPatch = Omit<EffortPatchBody, "archived" | "ideaText" | "notesText">;

function applyNullableField(
  next: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (value === null) delete next[key];
  else next[key] = value;
}

function applyEffortStoredPatch(effort: Effort, patch: EffortStoredPatch): Record<string, unknown> {
  const next: Record<string, unknown> = { ...effort };
  if (patch.decompositionGate !== undefined) next.decompositionGate = patch.decompositionGate;
  if (patch.executionGate !== undefined) next.executionGate = patch.executionGate;
  if (patch.outOfBand !== undefined) next.outOfBand = patch.outOfBand;
  if (patch.codeApprovalRequired === true) next.codeApprovalRequired = true;
  if (patch.codeApprovalRequired === false) delete next.codeApprovalRequired;
  if (patch.mergeBase !== undefined) applyNullableField(next, "mergeBase", patch.mergeBase);
  if (patch.mergePolicy !== undefined) applyNullableField(next, "mergePolicy", patch.mergePolicy);
  if (patch.labels !== undefined) {
    if (patch.labels.length === 0) delete next.labels;
    else next.labels = patch.labels;
  }
  if (patch.stakeholder !== undefined) applyNullableField(next, "stakeholder", patch.stakeholder);
  if (patch.novelty !== undefined) applyNullableField(next, "novelty", patch.novelty);
  if (patch.blastRadius !== undefined) applyNullableField(next, "blastRadius", patch.blastRadius);
  if (patch.needsAttention !== undefined) {
    next.needsAttention = patch.needsAttention;
    if (!patch.needsAttention) {
      next.attentionReason = null;
    } else if (patch.attentionReason !== undefined) {
      next.attentionReason = patch.attentionReason;
    }
  } else if (patch.attentionReason !== undefined) {
    next.attentionReason = patch.attentionReason;
  }
  return next;
}

function effortWithStoredPatch(effort: Effort, patch: EffortStoredPatch): Effort {
  return parsedEffort(applyEffortStoredPatch(effort, patch));
}

function assertEffortStakeholderPatch(patch: EffortStoredPatch): void {
  if (patch.stakeholder !== undefined && patch.stakeholder !== null) {
    assertWritablePin(patch.stakeholder);
  }
}

function commitArchived(effort: Effort, archived: boolean): Effort {
  const records = containedIssueRecords(effort.id);
  const next = parsedEffort({ ...effort, archived });
  writeEffort(next);
  writeContainedArchived(records, archived);
  return next;
}

/** The idea is the input to outline version 1; once that exists the outline is the spec. */
function writeEditableIdea(id: string, ideaText: string): void {
  if (outlineVersionExists(id)) {
    throw new IssueError(
      "conflict",
      `effort "${id}" has an outline, so its idea is read-only`,
    );
  }
  writeIdeaText(id, ideaText);
}

export function patchEffort(id: string, body: unknown): Promise<EffortDetail> {
  const parsed = effortPatchBodySchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, "invalid effort patch"));
  }
  const { archived, ideaText, notesText, ...stored } = parsed.data;
  const writesStored = Object.values(stored).some((value) => value !== undefined);
  assertEffortStakeholderPatch(stored);
  return serialize(() => {
    let effort = readEffort(id);
    if (ideaText !== undefined) writeEditableIdea(id, ideaText);
    if (notesText !== undefined) writeNotesText(id, notesText);
    if (writesStored) effort = effortWithStoredPatch(effort, stored);
    if (archived !== undefined) {
      effort = commitArchived(effort, archived);
    } else if (writesStored) {
      writeEffort(effort);
    }
    return detailOf(effort);
  });
}

/** Take an Effort off the auto-plan queue. */
export function clearEffortPlanQueuedAt(id: string): Promise<void> {
  return serialize(() => {
    const { planQueuedAt, ...effort } = readEffort(id);
    if (planQueuedAt !== undefined) writeEffort(effort);
  });
}

export function setEffortIdea(id: string, ideaText: string): Promise<{ id: string }> {
  return serialize(() => {
    readEffort(id);
    writeEditableIdea(id, ideaText);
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
    stakeholder,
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
    stakeholder,
    decompositionGate,
    executionGate,
    codeApprovalRequired,
    outOfBand,
    mergeBase,
    mergePolicy,
  };
}


