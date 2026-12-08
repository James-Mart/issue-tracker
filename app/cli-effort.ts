import { readFileSync } from "fs";
import { basename } from "path";
import type { Command } from "commander";
import { coerceBoolean, coerceEnum, coerceExecutionGate } from "./cli-coerce.js";
import {
  coerceNeedsAttentionSetPatch,
  parseStringArraySet,
  type ArraySetOptions,
} from "./cli-set-helpers.js";
import { formatGetValue } from "./cli-kind.js";
import { registerEffortOutlineCommands } from "./cli-effort-outline.js";
import { readCliFileArg } from "./cli-io.js";
import {
  refreshPinCatalogIfStale,
  withFreshPinCatalog,
} from "./cli-refresh-catalog.js";
import { planLevels } from "./server/discriminator-levels.js";
import { labelStoredModelId } from "./server/services/built-in-model-pins.js";
import { MERGE_POLICIES } from "./server/issue-constants.js";
import type { EffortPatchBody, EffortPlanPatch } from "./server/schemas/effort.js";
import {
  ideaFilePath,
  readEffort,
  readIdeaText,
  requireEffortDirectory,
} from "./server/services/effort-store.js";
import { printDeletionResult } from "./cli-deletion-result.js";
import type { EffortDetail } from "./server/services/efforts.js";

type Run = (action: () => unknown) => Promise<void>;

const STORED_FIELDS = new Set([
  "id",
  "title",
  "partOf",
  "archived",
  "labels",
  "stakeholder",
  "novelty",
  "blastRadius",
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
  "workRootCount",
]);

export async function effortGetValue(
  id: string,
  field: string,
): Promise<string | null> {
  if (field === "kind") {
    requireEffortDirectory(id);
    return "effort";
  }
  if (field === "artifacts") {
    requireEffortDirectory(id);
    const { effortArtifacts } = await import(
      "./server/services/effort-artifacts.js"
    );
    return formatGetValue(effortArtifacts(id));
  }
  if (
    field === "activity" ||
    field === "asks" ||
    field === "merged" ||
    field === "lifecycle"
  ) {
    const { effortLifecycle, effortPulse } = await import(
      "./server/services/effort-lifecycle-facts.js"
    );
    return formatGetValue(
      field === "lifecycle" ? effortLifecycle(id) : effortPulse(id)[field],
    );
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

export async function printEffortField(id: string, field: string): Promise<void> {
  const value = await effortGetValue(id, field);
  if (value === null) return;
  process.stdout.write(value.endsWith("\n") ? value : `${value}\n`);
}

export function printEffortView(id: string): void {
  const detail = readEffort(id);
  const ideaText = readIdeaText(id);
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
  if (detail.stakeholder) {
    lines.push(`stakeholder: ${labelStoredModelId(detail.stakeholder)}`);
  }
  if (detail.novelty) lines.push(`novelty: ${detail.novelty}`);
  if (detail.blastRadius) lines.push(`blastRadius: ${detail.blastRadius}`);
  if (detail.labels && detail.labels.length > 0) {
    lines.push(`labels: ${detail.labels.join(", ")}`);
  }
  if (detail.planQueuedAt) lines.push(`planQueuedAt: ${detail.planQueuedAt}`);
  if (detail.concludedAt) lines.push(`concludedAt: ${detail.concludedAt}`);
  console.log(lines.join("\n"));
  console.log();
  console.log(ideaText || "(no idea)");
}

function requireValue(field: string, value: string | undefined, clear: boolean): string {
  if (clear) throw new Error(`cannot clear ${field}`);
  if (value === undefined) throw new Error(`${field} requires a value`);
  return value;
}

function clearedEnum<T extends string>(
  field: string,
  value: string | undefined,
  clear: boolean,
  allowed: readonly T[],
): T | null {
  if (clear && value !== undefined) throw new Error("--clear does not take a value");
  if (clear) return null;
  if (value === undefined) throw new Error(`${field} requires a value`);
  return coerceEnum(value, field, allowed) as T;
}

type EffortSetOptions = ArraySetOptions & { reason?: string };

function assertEffortSetOptsForField(field: string, opts: EffortSetOptions): void {
  if (opts.add !== undefined || opts.remove !== undefined) {
    if (field !== "labels") {
      throw new Error("--add and --remove are only valid for labels");
    }
  }
  if (opts.reason !== undefined && field !== "needsAttention") {
    throw new Error("--reason is only valid for needsAttention");
  }
  if (opts.file !== undefined && field !== "labels") {
    throw new Error("--file is only valid for labels");
  }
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
      return { mergePolicy: clearedEnum(field, value, clear, MERGE_POLICIES) };
    default:
      throw new Error(`unknown or unsettable field "${field}" for effort`);
  }
}

function effortSetPatch(
  id: string,
  field: string,
  value: string | undefined,
  opts: EffortSetOptions,
): EffortPatchBody {
  assertEffortSetOptsForField(field, opts);
  const clear = opts.clear === true;
  switch (field) {
    case "archived":
      return {
        archived: coerceBoolean(requireValue(field, value, clear), field),
      };
    case "labels":
      return {
        labels: parseStringArraySet(
          "labels",
          value,
          opts,
          opts.add !== undefined || opts.remove !== undefined
            ? readEffort(id).labels
            : undefined,
        ),
      };
    case "stakeholder":
      if (clear) return { stakeholder: null };
      return { stakeholder: requireValue(field, value, clear) };
    case "novelty":
      return { novelty: clearedEnum("novelty", value, clear, planLevels) };
    case "blastRadius":
      return { blastRadius: clearedEnum("blastRadius", value, clear, planLevels) };
    case "needsAttention":
      return coerceNeedsAttentionSetPatch(value, clear, opts.reason);
    case "attentionReason":
      if (clear) return { attentionReason: null };
      return { attentionReason: requireValue(field, value, clear) };
    default:
      return planPatch(field, value, clear);
  }
}

export async function setEffortField(
  id: string,
  field: string,
  value: string | undefined,
  opts: EffortSetOptions,
): Promise<EffortDetail> {
  const patch = effortSetPatch(id, field, value, opts);
  if (typeof patch.stakeholder === "string") {
    await refreshPinCatalogIfStale();
  }
  const { patchEffort } = await import("./server/services/efforts.js");
  return patchEffort(id, patch);
}

async function printIdeaFileAttached(id: string, file: string): Promise<void> {
  const { putIdeaFile } = await import("./server/services/idea-files.js");
  const bytes = readFileSync(file);
  const meta = await putIdeaFile(id, basename(file), bytes);
  console.log(
    `attached ${meta.name} (${meta.size} bytes) — ${ideaFilePath(id, meta.name)}`,
  );
}

async function printIdeaFiles(id: string): Promise<void> {
  const { listIdeaFiles } = await import("./server/services/idea-files.js");
  const files = listIdeaFiles(id);
  if (files.length === 0) {
    console.log("(no files)");
    return;
  }
  for (const file of files) console.log(`${file.name}\t${file.size}`);
}

async function writeIdeaFileToStdout(id: string, name: string): Promise<void> {
  const { getIdeaFile } = await import("./server/services/idea-files.js");
  const { bytes } = await getIdeaFile(id, name);
  process.stdout.write(bytes);
}

async function printIdeaFileRemoved(id: string, name: string): Promise<void> {
  const { removeIdeaFile } = await import("./server/services/idea-files.js");
  await removeIdeaFile(id, name);
  console.log(`removed ${name} from ${id}`);
}

export function registerEffortCommands(program: Command, run: Run): void {
  const effort = program.command("effort").description("Effort record on a Project");

  effort
    .command("add")
    .description("create an Effort")
    .requiredOption("--in <projectId>", "parent project id")
    .requiredOption("--title <title>", "effort title")
    .option("--idea-file <path>", "read the idea text from a file (use - for stdin)")
    .option("--stakeholder <pin>", "planning driver model pin (omit for manual planning)")
    .action((opts: { in: string; title: string; ideaFile?: string; stakeholder?: string }) =>
      run(async () => {
        if (opts.stakeholder !== undefined) {
          await refreshPinCatalogIfStale();
        }
        const { createEffort } = await import("./server/services/efforts.js");
        return createEffort({
          projectId: opts.in,
          title: opts.title,
          ideaText: opts.ideaFile ? readCliFileArg(opts.ideaFile) : undefined,
          stakeholder: opts.stakeholder,
        });
      }),
    );

  effort
    .command("get")
    .argument("<id>", "effort id")
    .argument("<field>", "field name (camelCase)")
    .action((id: string, field: string) =>
      run(async () => {
        await printEffortField(id, field);
      }),
    );

  effort
    .command("set")
    .argument("<id>", "effort id")
    .argument("<field>", "field name (camelCase)")
    .argument("[value]", "new value")
    .option(
      "--clear",
      "clear the field (mergeBase, mergePolicy, labels, stakeholder, novelty, blastRadius, or needsAttention)",
    )
    .option("--file <path>", "read value from a file (use - for stdin)")
    .option("--reason <text>", "required when setting needsAttention true")
    .option("--add [ids...]", "union ids into labels")
    .option("--remove <ids...>", "drop ids from labels")
    .action((id: string, field: string, value: string | undefined, opts: EffortSetOptions) =>
      run(async () => setEffortField(id, field, value, opts)),
    );

  effort
    .command("view")
    .argument("<id>", "effort id")
    .description("print an Effort's metadata and idea text")
    .action((id: string) => run(() => printEffortView(id)));

  effort
    .command("conclude")
    .argument("<effortId>", "effort id")
    .requiredOption("--code-gate-verdict <verdict>", "gated or start")
    .description(
      "record the code-gate verdict on the Effort and maybe start a decomposer",
    )
    .action((id: string, opts: { codeGateVerdict: string }) =>
      run(async () => {
        const [{ agentSessions }, { concludeEffort, parseConcludeEffortRequest }] =
          await withFreshPinCatalog(() =>
            Promise.all([
              import("./server/services/agent-sessions.js"),
              import("./server/services/effort-conclude.js"),
            ]),
          );
        const request = parseConcludeEffortRequest({
          verdict: opts.codeGateVerdict,
        });
        const result = await concludeEffort(id, request, agentSessions);
        process.stdout.write(`${result.concludedAt}\n`);
        if (result.sessionId) {
          process.stdout.write(`${result.sessionId}\n`);
        }
      }),
    );

  effort
    .command("delete")
    .argument("<id>", "effort id")
    .description("delete an Effort, the issues it contains, and references to them")
    .action((id: string) =>
      run(async () => {
        const { removeEffort } = await import(
          "./server/services/effort-deletion.js"
        );
        printDeletionResult(await removeEffort(id));
      }),
    );

  const idea = effort.command("idea").description("the Effort's idea text and idea files");
  idea
    .command("view")
    .argument("<effortId>", "effort id")
    .action((id: string) =>
      run(async () => {
        await printEffortField(id, "ideaText");
      }),
    );
  idea
    .command("set")
    .argument("<effortId>", "effort id")
    .requiredOption("--file <path>", "read the idea text from a file (use - for stdin)")
    .action((id: string, opts: { file: string }) =>
      run(async () => {
        const { setEffortIdea } = await import("./server/services/efforts.js");
        return setEffortIdea(id, readCliFileArg(opts.file));
      }),
    );

  idea
    .command("attach")
    .argument("<effortId>", "effort id")
    .argument("<file>", "path to file to store")
    .description("store a file under the Effort's idea/ directory")
    .action((id: string, file: string) =>
      run(async () => {
        await printIdeaFileAttached(id, file);
      }),
    );

  idea
    .command("files")
    .argument("<effortId>", "effort id")
    .description("list idea file names and sizes")
    .action((id: string) =>
      run(async () => {
        await printIdeaFiles(id);
      }),
    );

  idea
    .command("download")
    .argument("<effortId>", "effort id")
    .argument("<name>", "idea file basename")
    .description("write one idea file's bytes to stdout")
    .action((id: string, name: string) =>
      run(async () => {
        await writeIdeaFileToStdout(id, name);
      }),
    );

  idea
    .command("remove")
    .argument("<effortId>", "effort id")
    .argument("<name>", "idea file basename")
    .description("remove one idea file")
    .action((id: string, name: string) =>
      run(async () => {
        await printIdeaFileRemoved(id, name);
      }),
    );

  registerEffortOutlineCommands(effort, run);
}
