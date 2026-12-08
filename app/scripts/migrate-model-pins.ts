#!/usr/bin/env -S npx tsx
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { refreshStorePathsFromEnv } from "../server/config.js";
import type { CreateModelPinBody } from "../server/schemas/model-pins.js";
import { assertGuestBoot } from "../server/services/guest-boot.js";
import { readModelPinStore } from "../server/services/model-pin-store.js";
import { createSettingsPin } from "../server/services/model-pin-writes.js";
import {
  derivePinAvailability,
  formatPinUnavailableReason,
  pinDefinitions,
  readFreshCatalog,
  retiredBuiltIns,
  toPinView,
  type PinServiceOptions,
  type PinView,
} from "../server/services/model-pins.js";
import {
  formatReferenceCounts,
  readStoredModelValues,
  REFERENCE_KINDS,
  rewriteModelReferences,
  totalReferences,
  zeroReferenceCounts,
  type ReferenceCounts,
  type ReferenceKind,
} from "../server/services/model-references.js";
import { assertStoreWritable } from "../server/services/store-read-only.js";

/** Settings pin created when stored values map to `default` and no `default` pin exists yet. */
export const DEFAULT_SETTINGS_PIN: CreateModelPinBody = {
  id: "default",
  baseModel: "default",
  params: [],
};

/** Legacy catalog ids mapped to model pin ids for stored reference rewrites. */
export const LEGACY_MODEL_MAPPING: ReadonlyMap<string, string> = new Map([
  ["claude-opus-5-5", "claude-opus-5-5-thinking-high"],
  ["claude-opus-5", "claude-opus-5-5-thinking-high"],
  ["claude-sonnet-5-5", "claude-opus-5-5-thinking-high"],
  ["grok-4.7", "cursor-grok-4.7"],
  ["grok-4.6", "cursor-grok-4.7"],
  ["grok-4.5", "cursor-grok-4.7"],
  ["gemini-4-neon", "gemini-4-neon-high"],
  ["claude-fable-5-2", "claude-fable-5-2-thinking-high-fast"],
  ["claude-fable-5-1", "claude-fable-5-2-thinking-high-fast"],
  ["claude-fable-5", "claude-fable-5-2-thinking-high-fast"],
  ["composer-2.5-fast", "composer-2.5"],
  ["default", "default"],
  ["auto", "default"],
]);

export interface PlannedRewrite {
  from: string;
  to: string;
  count: number;
}

export interface UnmappedValue {
  value: string;
  count: number;
}

export interface UnavailableTarget {
  pinId: string;
  reason: string;
}

export interface ModelPinMigrationPlan {
  pinsToCreate: CreateModelPinBody[];
  rewritesByKind: Record<ReferenceKind, PlannedRewrite[]>;
  unmappedByKind: Record<ReferenceKind, UnmappedValue[]>;
  unavailableTargets: UnavailableTarget[];
}

export interface ApplyModelPinMigrationResult {
  createdPins: string[];
  rewritten: ReferenceCounts;
}

export interface ParsedMigrateModelPinsArgs {
  apply: boolean;
  help: boolean;
}

const USAGE = `Usage: npm run migrate-model-pins -- [--apply]

Dry-run by default: lists pins to create, stored legacy model values to
rewrite grouped by reference kind, and unmapped values left as stored.

Options:
  --apply    Create needed pins and rewrite stored model values
  -h, --help Show this help`;

export function parseMigrateModelPinsArgs(
  argv: readonly string[],
): ParsedMigrateModelPinsArgs {
  let apply = false;
  let help = false;
  for (const arg of argv) {
    if (arg === "--apply") {
      apply = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new Error(`unknown argument "${arg}"\n\n${USAGE}`);
    }
  }
  return { apply, help };
}

function emptyByKind<T>(): Record<ReferenceKind, T[]> {
  return Object.fromEntries(
    REFERENCE_KINDS.map((kind) => [kind, [] as T[]]),
  ) as Record<ReferenceKind, T[]>;
}

function countByValue(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

/**
 * Scan every stored model reference and plan which settings pins to create,
 * which stored values to rewrite, which values are unmapped, and which needed
 * target pins are unavailable against the catalog. Writes nothing to the store.
 */
export async function planModelPinMigration(
  options: PinServiceOptions = {},
): Promise<ModelPinMigrationPlan> {
  refreshStorePathsFromEnv();

  const { storePath, ...catalogOptions } = options;
  const { models } = await readFreshCatalog(catalogOptions);
  const store = readModelPinStore(storePath);
  const existingPins = new Map<string, PinView>(
    pinDefinitions(store).map((pin) => [pin.id, toPinView(pin, models)]),
  );
  const retiredIds = new Set(retiredBuiltIns().map((entry) => entry.id));

  const stored = readStoredModelValues();
  const rewritesByKind = emptyByKind<PlannedRewrite>();
  const unmappedByKind = emptyByKind<UnmappedValue>();
  const neededTargets = new Set<string>();

  for (const kind of REFERENCE_KINDS) {
    for (const [value, count] of countByValue(stored[kind])) {
      if (existingPins.has(value) || retiredIds.has(value)) continue;

      const target = LEGACY_MODEL_MAPPING.get(value);
      if (target !== undefined) {
        neededTargets.add(target);
        if (value !== target) {
          rewritesByKind[kind].push({ from: value, to: target, count });
        }
        continue;
      }

      unmappedByKind[kind].push({ value, count });
    }
    rewritesByKind[kind].sort((a, b) => a.from.localeCompare(b.from));
    unmappedByKind[kind].sort((a, b) => a.value.localeCompare(b.value));
  }

  const pinsToCreate: CreateModelPinBody[] =
    neededTargets.has(DEFAULT_SETTINGS_PIN.id) &&
    !existingPins.has(DEFAULT_SETTINGS_PIN.id)
      ? [DEFAULT_SETTINGS_PIN]
      : [];

  const unavailableTargets: UnavailableTarget[] = [];
  for (const targetId of [...neededTargets].sort()) {
    const existing = existingPins.get(targetId);
    if (existing) {
      if (existing.availability.state === "unavailable") {
        unavailableTargets.push({
          pinId: targetId,
          reason: formatPinUnavailableReason(existing, existing.availability),
        });
      }
      continue;
    }

    if (targetId === DEFAULT_SETTINGS_PIN.id) {
      const availability = derivePinAvailability(DEFAULT_SETTINGS_PIN, models);
      if (availability.state === "unavailable") {
        unavailableTargets.push({
          pinId: targetId,
          reason: formatPinUnavailableReason(DEFAULT_SETTINGS_PIN, availability),
        });
      }
      continue;
    }

    unavailableTargets.push({
      pinId: targetId,
      reason: `target model pin "${targetId}" does not exist`,
    });
  }

  return {
    pinsToCreate,
    rewritesByKind,
    unmappedByKind,
    unavailableTargets,
  };
}

function buildRewriteMap(plan: ModelPinMigrationPlan): Map<string, string> {
  const rewrites = new Map<string, string>();
  for (const kind of REFERENCE_KINDS) {
    for (const entry of plan.rewritesByKind[kind]) {
      rewrites.set(entry.from, entry.to);
    }
  }
  return rewrites;
}

/**
 * Execute a migration plan: abort before any write when any needed target pin
 * is unavailable, create planned settings pins via the pin service, then
 * rewrite stored references via `rewriteModelReferences`.
 */
export async function applyModelPinMigration(
  plan: ModelPinMigrationPlan,
  options: PinServiceOptions = {},
): Promise<ApplyModelPinMigrationResult> {
  refreshStorePathsFromEnv();
  assertStoreWritable();

  if (plan.unavailableTargets.length > 0) {
    const details = plan.unavailableTargets
      .map((entry) => `- ${entry.reason}`)
      .join("\n");
    throw new Error(
      `aborting migration before any write — unavailable target pin(s):\n${details}`,
    );
  }

  const createdPins: string[] = [];
  for (const pin of plan.pinsToCreate) {
    await createSettingsPin(pin, options);
    createdPins.push(pin.id);
  }

  const rewriteMap = buildRewriteMap(plan);
  const rewritten =
    rewriteMap.size > 0
      ? await rewriteModelReferences(rewriteMap)
      : zeroReferenceCounts();

  return { createdPins, rewritten };
}

/** Format a migration plan for stdout (shared by dry-run and `--apply`). */
export function formatMigrationPlan(plan: ModelPinMigrationPlan): string {
  const lines: string[] = [];

  lines.push("Pins to create:");
  if (plan.pinsToCreate.length === 0) {
    lines.push("  (none)");
  } else {
    for (const pin of plan.pinsToCreate) {
      const params =
        pin.params.length > 0
          ? pin.params.map((param) => `${param.id}=${param.value}`).join(", ")
          : "none";
      lines.push(`  ${pin.id} (base: ${pin.baseModel}, params: ${params})`);
    }
  }

  lines.push("");
  lines.push("Rewrites:");
  const rewriteKinds = REFERENCE_KINDS.filter(
    (kind) => plan.rewritesByKind[kind].length > 0,
  );
  if (rewriteKinds.length === 0) {
    lines.push("  (none)");
  } else {
    for (const kind of rewriteKinds) {
      lines.push(`  ${kind}:`);
      for (const entry of plan.rewritesByKind[kind]) {
        lines.push(`    ${entry.from} -> ${entry.to} (${entry.count})`);
      }
    }
  }

  lines.push("");
  lines.push("Unmapped (left as stored):");
  const unmappedKinds = REFERENCE_KINDS.filter(
    (kind) => plan.unmappedByKind[kind].length > 0,
  );
  if (unmappedKinds.length === 0) {
    lines.push("  (none)");
  } else {
    for (const kind of unmappedKinds) {
      lines.push(`  ${kind}:`);
      for (const entry of plan.unmappedByKind[kind]) {
        lines.push(`    ${entry.value} (${entry.count})`);
      }
    }
  }

  if (plan.unavailableTargets.length > 0) {
    lines.push("");
    lines.push("Unavailable target pins:");
    for (const target of plan.unavailableTargets) {
      lines.push(`  ${target.pinId}: ${target.reason}`);
    }
  }

  return lines.join("\n");
}

function formatAppliedSummary(result: ApplyModelPinMigrationResult): string {
  const parts: string[] = [];
  if (result.createdPins.length > 0) {
    parts.push(`created pin(s): ${result.createdPins.join(", ")}`);
  }
  const rewrittenTotal = totalReferences(result.rewritten);
  if (rewrittenTotal > 0) {
    parts.push(`rewrote ${formatReferenceCounts(result.rewritten)}`);
  }
  return parts.length > 0
    ? `Applied: ${parts.join("; ")}.`
    : "Applied: nothing to create or rewrite.";
}

export interface CliIo {
  log: (line: string) => void;
}

export async function runMigrateModelPinsCli(
  argv: readonly string[],
  options: PinServiceOptions = {},
  io: CliIo = { log: console.log },
): Promise<void> {
  const args = parseMigrateModelPinsArgs(argv);
  if (args.help) {
    io.log(USAGE);
    return;
  }

  refreshStorePathsFromEnv();
  assertGuestBoot();
  const plan = await planModelPinMigration(options);
  io.log(formatMigrationPlan(plan));

  if (!args.apply) {
    io.log("\nDry run — no changes written. Re-run with --apply to write.");
    return;
  }

  const applied = await applyModelPinMigration(plan, options);
  io.log(`\n${formatAppliedSummary(applied)}`);
}

const isMain =
  process.argv[1] != null &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  runMigrateModelPinsCli(process.argv.slice(2)).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
