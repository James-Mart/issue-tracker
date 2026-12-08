import { readAppConfig, writeDecomposerModelSlot } from "../app-config.js";
import { DECOMPOSER_SLOTS, type DecomposerSlot } from "../decomposer-slots.js";
import {
  discriminatorCellValues,
  readDiscriminator,
  rewriteDiscriminatorCells,
} from "../discriminator.js";
import type { ConversationMeta } from "../schemas.js";
import type { Effort } from "../schemas/effort.js";
import { storedConversationMetas } from "./conversation-ids.js";
import { persistConversationMeta } from "./conversation-meta-index.js";
import { serialize as serializeConversationWrites } from "./conversations.js";
import { readableEfforts, writeEffort } from "./effort-store.js";
import {
  assertWritesKeepIntegrity,
  commitIssueBatch,
  ensureMigrations,
  readAll,
  serialize as serializeIssueWrites,
  type IssueWrite,
} from "./issues.js";
import type { TaskIssue } from "./task-model-source.js";

/** Stored model values naming a model id, per place a model value is stored. */
export type ReferenceCounts = {
  taskModel: number;
  effortStakeholder: number;
  mappingCells: number;
  decomposerSlots: number;
  conversations: number;
};

type TaskNamingModel = TaskIssue & { model: string };
type EffortNamingModel = Effort & { stakeholder: string };
type DecomposerSlotNamingModel = { slot: DecomposerSlot; model: string };

export function totalReferences(counts: ReferenceCounts): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

/** Nonzero counts as `kind=count`, comma-separated, e.g. `taskModel=2, conversations=5`. */
export function formatReferenceCounts(counts: ReferenceCounts): string {
  return Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${kind}=${count}`)
    .join(", ");
}

/** How many stored model values name `id`, archived issues and conversations included. */
export function countModelReferences(id: string): ReferenceCounts {
  const ids = new Set([id]);
  return {
    taskModel: tasksNaming(ids).length,
    effortStakeholder: effortsNaming(ids).length,
    mappingCells: discriminatorCellValues(readDiscriminator()).filter((key) =>
      ids.has(key),
    ).length,
    decomposerSlots: decomposerSlotsNaming(ids).length,
    conversations: conversationsNaming(ids).length,
  };
}

/**
 * Point every stored model value that is a key of `rewrites` at its target:
 * Task `model`, Effort `stakeholder`, model mapping cells, decomposer slots,
 * and conversation models. Targets are written as given, without write
 * validation; the caller vouches for them. A conversation's `meta.json` model
 * is rewritten; its transcript and delegation records are not. Returns what
 * was rewritten per reference kind.
 */
export async function rewriteModelReferences(
  rewrites: ReadonlyMap<string, string>,
): Promise<ReferenceCounts> {
  const ids = new Set(rewrites.keys());
  const target = (key: string): string => {
    const to = rewrites.get(key);
    if (to === undefined) throw new Error(`no rewrite target for "${key}"`);
    return to;
  };

  const stored = await serializeIssueWrites(() => {
    ensureMigrations();
    const now = new Date().toISOString();
    const taskWrites: IssueWrite[] = tasksNaming(ids).map((task) => ({
      issue: { ...task, model: target(task.model), updatedAt: now },
    }));
    assertWritesKeepIntegrity(taskWrites, readAll().issues);
    commitIssueBatch(taskWrites, []);

    const efforts = effortsNaming(ids);
    for (const effort of efforts) {
      writeEffort({ ...effort, stakeholder: target(effort.stakeholder) });
    }

    const mappingCells = rewriteDiscriminatorCells(rewrites);

    const slots = decomposerSlotsNaming(ids);
    for (const { slot, model } of slots) {
      writeDecomposerModelSlot(slot, target(model));
    }

    return {
      taskModel: taskWrites.length,
      effortStakeholder: efforts.length,
      mappingCells,
      decomposerSlots: slots.length,
    };
  });

  const conversations = await serializeConversationWrites(() => {
    const metas = conversationsNaming(ids);
    for (const meta of metas) {
      persistConversationMeta({ ...meta, model: target(meta.model) });
    }
    return metas.length;
  });

  return { ...stored, conversations };
}

function tasksNaming(ids: ReadonlySet<string>): TaskNamingModel[] {
  return readAll().issues.filter(
    (issue): issue is TaskNamingModel =>
      issue.kind === "task" && issue.model !== undefined && ids.has(issue.model),
  );
}

function effortsNaming(ids: ReadonlySet<string>): EffortNamingModel[] {
  return readableEfforts().filter(
    (effort): effort is EffortNamingModel =>
      effort.stakeholder !== undefined && ids.has(effort.stakeholder),
  );
}

/** Stored slots only; an unset slot falls back to a built-in pin and names nothing. */
function decomposerSlotsNaming(
  ids: ReadonlySet<string>,
): DecomposerSlotNamingModel[] {
  const stored = readAppConfig().decomposer ?? {};
  return DECOMPOSER_SLOTS.flatMap((slot) => {
    const model = stored[slot];
    return model !== undefined && ids.has(model) ? [{ slot, model }] : [];
  });
}

function conversationsNaming(ids: ReadonlySet<string>): ConversationMeta[] {
  return storedConversationMetas().filter((meta) => ids.has(meta.model));
}
