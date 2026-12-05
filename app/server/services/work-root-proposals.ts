import { DECOMPOSER_SLOTS, type DecomposerSlot } from "../decomposer-slots.js";
import { isWorkRootKind } from "../kind.js";
import { nextSiblingOrder } from "../order.js";
import { parseIssue, type Issue, type LastTurn } from "../schemas.js";
import { formatZodError } from "../schemas/issue.js";
import {
  isCopiedChain,
  proposalDocSchema,
  type ProposalDoc,
  type ShapedStory,
  type ShapeGate,
} from "../schemas/work-root-proposal.js";
import { readConversationMeta } from "./conversations.js";
import { copiedChainWrites, requireCopyableChain } from "./copied-stories.js";
import { derive } from "./derive.js";
import { idsOccupyingStore } from "./effort-store.js";
import { latestOutlineVersionIfAny } from "./effort-outline.js";
import { IssueError, refuseConflict } from "./errors.js";
import {
  assertWritesKeepIntegrity,
  commitIssueBatch,
  ensureMigrations,
  readAll,
  readIssueOrThrow,
  serialize,
  type IssueWrite,
} from "./issues.js";
import {
  clearFillSession,
  clearSlotRecord,
  isReadySlotRecord,
  readSlotRecord,
  writeFillSession,
  writeSlotRecord,
} from "./proposal-slot-store.js";
import { isRunLive } from "./run-live.js";
import { assertStoreWritable } from "./store-read-only.js";
import { refuseSupersededWorkRoot } from "./superseded-work-root.js";
import { lastTurnFromTranscriptFile } from "./transcript-page.js";
import type { RootIssue } from "./work-root-record.js";

/**
 * `empty` — the slot holds nothing. `shaping` — its decomposer run has not
 * ended and no proposal is stored. `ready` — a proposal is stored. `failed` —
 * its decomposer run ended without a ready proposal.
 */
export type ProposalSlotState = "empty" | "shaping" | "ready" | "failed";

export interface ProposalSlotView {
  slot: DecomposerSlot;
  state: ProposalSlotState;
  conversationId?: string;
  /** How the decomposer's run ended, on a `failed` slot. */
  lastTurn?: LastTurn;
  savedAt?: string;
  proposal?: ProposalDoc;
}

export type ProposalSaveResult =
  | { shapeGate: "on"; slot: ProposalSlotView }
  | { shapeGate: "off"; created: string[] };

/** Work root `id`. Any other kind is refused. */
export function requireWorkRoot(issues: Issue[], id: string): RootIssue {
  const issue = issues.find((candidate) => candidate.id === id) ?? readIssueOrThrow(id);
  if (!isWorkRootKind(issue)) {
    throw new IssueError("validation", `"${id}" is a ${issue.kind}, not a work root`);
  }
  return issue;
}

/** A proposal can be saved or approved only on an unarchived work root that is not superseded. */
export function requireShapeableRoot(root: RootIssue, issues: Issue[]): void {
  if (root.archived) {
    refuseConflict("archived", `work root "${root.id}" is archived`);
  }
  refuseSupersededWorkRoot(root.id, derive(issues).byId);
}

/**
 * The proposal in `raw` for work root `root`, refused unless it names that
 * work root, its Story ids are new to the store and unique, each copied
 * chain is one `requireCopyableChain` accepts and is named once, and each
 * `stackedOn` names an earlier shaped Story of the proposal or a Story
 * already in the work root. `leftOut` is refused when the work root has no
 * source.
 */
export function parseProposalFor(raw: unknown, root: RootIssue, issues: Issue[]): ProposalDoc {
  const parsed = proposalDocSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, "invalid proposal"));
  }
  const doc = parsed.data;
  if (doc.root !== root.id) {
    throw new IssueError(
      "validation",
      `proposal names work root "${doc.root}", not "${root.id}"`,
    );
  }
  if (doc.leftOut !== undefined && root.source === undefined) {
    throw new IssueError("validation", `leftOut: work root "${root.id}" has no source`);
  }
  const taken = idsOccupyingStore(issues.map((issue) => issue.id));
  const rootStories = new Set(
    issues
      .filter((issue) => issue.kind === "story" && issue.partOf === root.id)
      .map((story) => story.id),
  );
  const earlier = new Set<string>();
  const copied = new Set<string>();
  for (const story of doc.children) {
    let entry: string;
    if (isCopiedChain(story)) {
      if (copied.has(story.copyOf)) {
        throw new IssueError("validation", `duplicate copyOf "${story.copyOf}"`);
      }
      requireCopyableChain(story, root, issues);
      entry = `the copy of "${story.copyOf}"`;
    } else {
      if (earlier.has(story.id)) {
        throw new IssueError("validation", `duplicate id "${story.id}"`);
      }
      if (taken.has(story.id)) {
        throw new IssueError("validation", `issue id "${story.id}" is already in the store`);
      }
      entry = `Story "${story.id}"`;
    }
    if (story.stackedOn && !earlier.has(story.stackedOn) && !rootStories.has(story.stackedOn)) {
      throw new IssueError(
        "validation",
        `${entry} is stacked on "${story.stackedOn}", which is neither an earlier Story of the proposal nor a Story of work root "${root.id}"`,
      );
    }
    if (isCopiedChain(story)) copied.add(story.copyOf);
    else earlier.add(story.id);
  }
  return doc;
}

function shapedStoryWrite(
  story: ShapedStory,
  root: RootIssue,
  issues: Issue[],
  coversOutlineVersion: number | undefined,
  now: string,
): IssueWrite {
  const parsed = parseIssue({
    id: story.id,
    kind: "story",
    title: story.title,
    partOf: root.id,
    ...(story.stackedOn ? { stackedOn: story.stackedOn } : {}),
    order: nextSiblingOrder(issues, "story", root.id, story.stackedOn),
    ...(coversOutlineVersion !== undefined ? { coversOutlineVersion } : {}),
    createdAt: now,
    updatedAt: now,
  });
  if (!parsed.ok) throw new IssueError("validation", parsed.message);
  return { issue: parsed.issue, description: story.description };
}

/**
 * Writes that create the proposal's Stories under `root`, refused when they
 * would leave `issues` with an integrity problem. A shaped Story has no
 * Tasks and covers the Effort's latest outline version; a copied chain is
 * written as `copiedChainWrites` says. When the proposal carries `leftOut`
 * and the work root does not already store that statement, the work root is
 * in the batch with it stored.
 */
export function proposedStoryWrites(
  root: RootIssue,
  doc: ProposalDoc,
  issues: Issue[],
  now: string,
): IssueWrite[] {
  const coversOutlineVersion = latestOutlineVersionIfAny(root.effort);
  const prospective = [...issues];
  const shapedIds = doc.children
    .filter((story): story is ShapedStory => !isCopiedChain(story))
    .map((story) => story.id);
  const taken = idsOccupyingStore([...issues.map((issue) => issue.id), ...shapedIds]);
  const storyWrites = doc.children.flatMap((story) => {
    const chainOrStory = isCopiedChain(story)
      ? copiedChainWrites(story, root, prospective, taken, now)
      : [shapedStoryWrite(story, root, prospective, coversOutlineVersion, now)];
    prospective.push(...chainOrStory.map(({ issue }) => issue));
    return chainOrStory;
  });
  const leftOutWrites: IssueWrite[] = [];
  if (doc.leftOut !== undefined && doc.leftOut !== root.leftOut) {
    const parsed = parseIssue({ ...root, leftOut: doc.leftOut, updatedAt: now });
    if (!parsed.ok) throw new IssueError("validation", parsed.message);
    leftOutWrites.push({ issue: parsed.issue });
  }
  const writes = [...leftOutWrites, ...storyWrites];
  assertWritesKeepIntegrity(writes, issues);
  return writes;
}

/**
 * Save `raw` as the proposal in `slot` of work root `rootId`. With the shape
 * gate off, the proposal's Stories are created in the same write, `leftOut`
 * is stored on the work root when the proposal carries it, and the slot
 * is left empty. With it on, the proposal replaces whatever the slot stored
 * and keeps the slot's decomposer conversation.
 *
 * Refused while the work root is archived (`409` reason `archived`) or
 * superseded (the superseded refusal), and for a proposal `parseProposalFor`
 * refuses.
 */
export function saveProposal(
  rootId: string,
  slot: DecomposerSlot,
  raw: unknown,
  shapeGate: ShapeGate,
): Promise<ProposalSaveResult> {
  return serialize(() => {
    assertStoreWritable();
    ensureMigrations();
    const { issues } = readAll();
    const root = requireWorkRoot(issues, rootId);
    requireShapeableRoot(root, issues);
    const proposal = parseProposalFor(raw, root, issues);
    const savedAt = new Date().toISOString();
    const conversationId = readSlotRecord(root, slot)?.conversationId;

    if (shapeGate === "off") {
      const writes = proposedStoryWrites(root, proposal, issues, savedAt);
      commitIssueBatch(writes, []);
      clearSlotRecord(root, slot);
      if (conversationId !== undefined) writeFillSession(root, conversationId);
      const created = writes
        .filter(({ issue }) => issue.kind === "story")
        .map(({ issue }) => issue.id);
      return { shapeGate, created };
    }

    const record = { conversationId, proposal, savedAt };
    writeSlotRecord(root, slot, record);
    return { shapeGate, slot: { slot, state: "ready", ...record } };
  });
}

/**
 * Record `conversationId` as the decomposer that shapes `slot` of work root
 * `rootId`. The slot starts over: a proposal it stored is dropped.
 */
export function assignShapingSession(
  rootId: string,
  slot: DecomposerSlot,
  conversationId: string,
): Promise<void> {
  return serialize(() => {
    assertStoreWritable();
    const root = requireWorkRoot(readAll().issues, rootId);
    clearFillSession(root);
    writeSlotRecord(root, slot, { conversationId });
  });
}

/** State of a slot that stores no proposal, from its decomposer's run. */
function shapingSessionView(
  slot: DecomposerSlot,
  conversationId: string,
): ProposalSlotView {
  if (isRunLive(conversationId)) return { slot, state: "shaping", conversationId };
  const lastTurn =
    readConversationMeta(conversationId).lastTurn ?? lastTurnFromTranscriptFile(conversationId);
  if (lastTurn === undefined || lastTurn.end === "human") {
    return { slot, state: "shaping", conversationId };
  }
  return { slot, state: "failed", conversationId, lastTurn };
}

function slotView(root: RootIssue, slot: DecomposerSlot): ProposalSlotView {
  const record = readSlotRecord(root, slot);
  if (!record) return { slot, state: "empty" };
  if (isReadySlotRecord(record)) return { slot, state: "ready", ...record };
  return shapingSessionView(slot, record.conversationId);
}

/** Proposal slot `slot` of work root `rootId` and its state. */
export function viewProposal(rootId: string, slot: DecomposerSlot): ProposalSlotView {
  return slotView(requireWorkRoot(readAll().issues, rootId), slot);
}

/** Every proposal slot of work root `rootId` and its state. */
export function viewProposals(rootId: string): ProposalSlotView[] {
  const root = requireWorkRoot(readAll().issues, rootId);
  return DECOMPOSER_SLOTS.map((slot) => slotView(root, slot));
}
