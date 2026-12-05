import { existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import { dirname, join } from "path";
import { DECOMPOSER_SLOTS, type DecomposerSlot } from "../decomposer-slots.js";
import { formatZodError } from "../schemas/issue.js";
import {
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

/** The stored record of `slot` on `root`; undefined when the slot holds nothing. */
export function readSlotRecord(
  root: RootIssue,
  slot: DecomposerSlot,
): ProposalSlotRecord | undefined {
  const path = slotRecordPath(root, slot);
  if (!existsSync(path)) return undefined;
  const label = `${slot} proposal of work root "${root.id}"`;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new IssueError("validation", `invalid ${label}: ${detail}`);
  }
  const parsed = proposalSlotRecordSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IssueError("validation", formatZodError(parsed.error, `invalid ${label}`));
  }
  return parsed.data;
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

/** Whether a proposal on `root` waits for Approve. */
export function hasReadyProposal(root: RootIssue): boolean {
  return DECOMPOSER_SLOTS.some((slot) => isReadySlotRecord(readSlotRecord(root, slot)));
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
