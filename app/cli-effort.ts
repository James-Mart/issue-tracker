import type { Command } from "commander";
import { coerceBoolean, coerceEnum, coerceExecutionGate } from "./cli-coerce.js";
import { formatGetValue } from "./cli-kind.js";
import { readCliFileArg } from "./cli-io.js";
import { MERGE_POLICIES, type MergePolicy } from "./server/issue-constants.js";
import type { EffortPlanPatch } from "./server/schemas/effort.js";
import { effortArtifacts } from "./server/services/effort-artifacts.js";
import {
  readEffort,
  readIdeaText,
  requireEffortDirectory,
} from "./server/services/effort-store.js";
import {
  createEffort,
  readEffortDetail,
  setEffortIdea,
  setEffortPlan,
  type EffortDetail,
} from "./server/services/efforts.js";

type Run = (action: () => unknown) => Promise<void>;

const STORED_FIELDS = new Set([
  "id",
  "title",
  "partOf",
  "archived",
  "labels",
  "stakeholder",
  "needsAttention",
  "attentionReason",
  "decompositionGate",
  "executionGate",
  "codeApprovalRequired",
  "outOfBand",
  "mergeBase",
  "mergePolicy",
  "planQueuedAt",
  "concludedAt",
]);

export function effortGetValue(id: string, field: string): string | null {
  if (field === "kind") {
    requireEffortDirectory(id);
    return "effort";
  }
  if (field === "artifacts") {
    requireEffortDirectory(id);
    return formatGetValue(effortArtifacts(id));
  }
  if (field === "ideaText") {
    requireEffortDirectory(id);
    return formatGetValue(readIdeaText(id));
  }
  if (!STORED_FIELDS.has(field)) {
    throw new Error(`unknown field "${field}" for effort`);
  }
  return formatGetValue((readEffort(id) as Record<string, unknown>)[field]);
}

export function printEffortField(id: string, field: string): void {
  const value = effortGetValue(id, field);
  if (value === null) return;
  process.stdout.write(value.endsWith("\n") ? value : `${value}\n`);
}

export function printEffortView(id: string): void {
  const detail = readEffortDetail(id);
  const lines = [
    `id: ${detail.id}`,
    "kind: effort",
    `title: ${detail.title}`,
    `partOf: ${detail.partOf}`,
    `archived: ${detail.archived}`,
    `decompositionGate: ${detail.decompositionGate}`,
    `executionGate: ${detail.executionGate}`,
    `outOfBand: ${detail.outOfBand}`,
    `needsAttention: ${detail.needsAttention}`,
  ];
  if (detail.codeApprovalRequired) lines.push("codeApprovalRequired: true");
  if (detail.mergeBase) lines.push(`mergeBase: ${detail.mergeBase}`);
  if (detail.mergePolicy) lines.push(`mergePolicy: ${detail.mergePolicy}`);
  if (detail.stakeholder) lines.push(`stakeholder: ${detail.stakeholder}`);
  if (detail.labels && detail.labels.length > 0) {
    lines.push(`labels: ${detail.labels.join(", ")}`);
  }
  if (detail.planQueuedAt) lines.push(`planQueuedAt: ${detail.planQueuedAt}`);
  if (detail.concludedAt) lines.push(`concludedAt: ${detail.concludedAt}`);
  console.log(lines.join("\n"));
  console.log();
  console.log(detail.ideaText || "(no idea)");
}

function requireValue(field: string, value: string | undefined, clear: boolean): string {
  if (clear) throw new Error(`cannot clear ${field}`);
  if (value === undefined) throw new Error(`${field} requires a value`);
  return value;
}

function planPatch(field: string, value: string | undefined, clear: boolean): EffortPlanPatch {
  if (clear && value !== undefined) throw new Error("--clear does not take a value");
  switch (field) {
    case "decompositionGate":
      return { decompositionGate: coerceBoolean(requireValue(field, value, clear), field) };
    case "executionGate":
      return { executionGate: coerceExecutionGate(requireValue(field, value, clear)) };
    case "codeApprovalRequired":
      return {
        codeApprovalRequired: coerceBoolean(requireValue(field, value, clear), field),
      };
    case "outOfBand":
      return { outOfBand: coerceBoolean(requireValue(field, value, clear), field) };
    case "mergeBase":
      if (clear) return { mergeBase: null };
      if (value === undefined) throw new Error("mergeBase requires a value");
      return { mergeBase: value };
    case "mergePolicy":
      if (clear) return { mergePolicy: null };
      if (value === undefined) throw new Error("mergePolicy requires a value");
      return {
        mergePolicy: coerceEnum(value, field, MERGE_POLICIES) as MergePolicy,
      };
    default:
      throw new Error(`unknown or unsettable field "${field}" for effort`);
  }
}

export function setEffortField(
  id: string,
  field: string,
  value: string | undefined,
  clear: boolean,
): Promise<EffortDetail> {
  return setEffortPlan(id, planPatch(field, value, clear));
}

type EffortSetOptions = { clear?: boolean };

export function registerEffortCommands(program: Command, run: Run): void {
  const effort = program.command("effort").description("Effort record on a Project");

  effort
    .command("add")
    .description("create an Effort")
    .requiredOption("--in <projectId>", "parent project id")
    .requiredOption("--title <title>", "effort title")
    .option("--idea-file <path>", "read the idea text from a file (use - for stdin)")
    .action((opts: { in: string; title: string; ideaFile?: string }) =>
      run(() =>
        createEffort({
          projectId: opts.in,
          title: opts.title,
          ideaText: opts.ideaFile ? readCliFileArg(opts.ideaFile) : undefined,
        }),
      ),
    );

  effort
    .command("get")
    .argument("<id>", "effort id")
    .argument("<field>", "field name (camelCase)")
    .action((id: string, field: string) => run(() => printEffortField(id, field)));

  effort
    .command("set")
    .argument("<id>", "effort id")
    .argument("<field>", "field name (camelCase)")
    .argument("[value]", "new value")
    .option("--clear", "clear mergeBase or mergePolicy")
    .action((id: string, field: string, value: string | undefined, opts: EffortSetOptions) =>
      run(() => setEffortField(id, field, value, opts.clear === true)),
    );

  effort
    .command("view")
    .argument("<id>", "effort id")
    .description("print an Effort's metadata and idea text")
    .action((id: string) => run(() => printEffortView(id)));

  const idea = effort.command("idea").description("the Effort's idea text");
  idea
    .command("view")
    .argument("<effortId>", "effort id")
    .action((id: string) => run(() => printEffortField(id, "ideaText")));
  idea
    .command("set")
    .argument("<effortId>", "effort id")
    .requiredOption("--file <path>", "read the idea text from a file (use - for stdin)")
    .action((id: string, opts: { file: string }) =>
      run(() => setEffortIdea(id, readCliFileArg(opts.file))),
    );
}
