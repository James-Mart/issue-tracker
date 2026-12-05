import { existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { dirname, join } from "path";
import type { z } from "zod";
import { DECOMPOSER_SLOTS, type DecomposerSlot } from "../decomposer-slots.js";
import { formatZodError } from "../schemas/issue.js";
import {
  fillSessionRecordSchema,
  proposalSlotRecordSchema,
  type ProposalDoc,
  type ProposalSlotRecord,
} from "../schemas/work-root-proposal.js";
import { effortRootsDir } from "./effort-store.js";
import { IssueError } from "./errors.js";
import { replaceFileAtomically } from "./issues-store-lock.js";
import type { RootIssue } from "./work-root-record.js";

function slotRecordPath(root: RootIssue, slot: DecomposerSlot): string {
  return join(effortRootsDir(root.effort), root.id, "proposals", `${slot}.json`);
}

function fillRecordPath(root: RootIssue): string {
  return join(effortRootsDir(root.effort), root.id, "proposals", "fill.json");
}

function readProposalJsonRecord<T>(
  path: string,
  schema: z.ZodType<T>,
  label: string,
): T | undefined {
  if (!existsSync(path)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new IssueError("validation", `invalid ${label}: ${detail}`);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, `invalid ${label}`));
  }
  return parsed.data;
}

/** One non-empty proposal slot on a work root, as lifecycle derivation reads it. */
export type RootProposalSlotFacts = {
  slot: DecomposerSlot;
  conversationId?: string;
  ready: boolean;
};

/** Stored proposal-slot and fill-session facts of one work root. */
export type RootShapeFacts = {
  slots: RootProposalSlotFacts[];
  fillConversationId?: string;
};

/** The stored record of `slot` on `root`; undefined when the slot holds nothing. */
export function readSlotRecord(
  root: RootIssue,
  slot: DecomposerSlot,
): ProposalSlotRecord | undefined {
  return readProposalJsonRecord(
    slotRecordPath(root, slot),
    proposalSlotRecordSchema,
    `${slot} proposal of work root "${root.id}"`,
  );
}

/** A slot record that stores a proposal. */
export type ReadySlotRecord = Extract<ProposalSlotRecord, { proposal: ProposalDoc }>;

/** A slot is ready when its record stores a proposal. */
export function isReadySlotRecord(
  record: ProposalSlotRecord | undefined,
): record is ReadySlotRecord {
  return record !== undefined && "proposal" in record;
}

export type ReadySlot = { slot: DecomposerSlot; record: ReadySlotRecord };

/** The slots of `root` whose proposal waits for Approve, primary first. */
export function readySlots(root: RootIssue): ReadySlot[] {
  return DECOMPOSER_SLOTS.flatMap((slot): ReadySlot[] => {
    const record = readSlotRecord(root, slot);
    return isReadySlotRecord(record) ? [{ slot, record }] : [];
  });
}

export function writeSlotRecord(
  root: RootIssue,
  slot: DecomposerSlot,
  record: ProposalSlotRecord,
): void {
  const path = slotRecordPath(root, slot);
  mkdirSync(dirname(path), { recursive: true });
  replaceFileAtomically(path, `${JSON.stringify(record, null, 2)}\n`);
}

export function clearSlotRecord(root: RootIssue, slot: DecomposerSlot): void {
  rmSync(slotRecordPath(root, slot), { force: true });
}

/** Empty every slot of `root`. */
export function clearSlotRecords(root: RootIssue): void {
  for (const slot of DECOMPOSER_SLOTS) clearSlotRecord(root, slot);
}

/** The decomposer conversation filling `root` after a proposal was applied, if recorded. */
export function readFillSession(root: RootIssue): string | undefined {
  return readProposalJsonRecord(
    fillRecordPath(root),
    fillSessionRecordSchema,
    `fill session of work root "${root.id}"`,
  )?.conversationId;
}

export function writeFillSession(root: RootIssue, conversationId: string): void {
  const path = fillRecordPath(root);
  mkdirSync(dirname(path), { recursive: true });
  replaceFileAtomically(path, `${JSON.stringify({ conversationId }, null, 2)}\n`);
}

export function clearFillSession(root: RootIssue): void {
  rmSync(fillRecordPath(root), { force: true });
}

/** Stored proposal slots and fill session of `root`, for lifecycle derivation. */
export function readRootShapeFacts(root: RootIssue): RootShapeFacts {
  const slots = DECOMPOSER_SLOTS.flatMap((slot) => {
    const record = readSlotRecord(root, slot);
    if (!record) return [];
    return [{ slot, ready: isReadySlotRecord(record), conversationId: record.conversationId }];
  });
  const fillConversationId = slots.length === 0 ? readFillSession(root) : undefined;
  return { slots, fillConversationId };
}
