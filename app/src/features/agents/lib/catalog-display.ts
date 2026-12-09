import { ABILITIES, type Ability } from "@server/capability-abilities";

export const CATALOG_ABILITIES: readonly Ability[] = ABILITIES;

export const ABILITY_LABELS: Record<Ability, string> = {
  editFiles: "Edit files",
  runCommands: "Run commands",
  delegate: "Delegate",
  verificationStack: "Verification stack",
  driveBrowser: "Drive a browser",
  searchWeb: "Search the web",
};

export const READS_ONLY_LABEL = "Reads only";

export type InstructionKind = "rule" | "skill" | "roleBody";

const INSTRUCTION_KIND_LABELS: Record<InstructionKind, string> = {
  rule: "Rule",
  skill: "Skill",
  roleBody: "Role body",
};

export function abilityLabel(ability: Ability): string {
  return ABILITY_LABELS[ability];
}

export function formatRoleCount(count: number): string {
  return count === 1 ? "1 role" : `${count} roles`;
}

export function formatAdditionCount(count: number): string {
  return count === 1 ? "1 addition" : `${count} additions`;
}

export function instructionKindLabel(kind: InstructionKind): string {
  return INSTRUCTION_KIND_LABELS[kind];
}

/**
 * Display name for an injected file: a skill uses its parent directory's name;
 * a rule or role body uses its filename without `_issue-tracker-` /
 * `issue-tracker-` and without `.md`.
 */
export function instructionShortName(
  kind: InstructionKind,
  pluginRelativePath: string,
): string {
  const parts = pluginRelativePath.split("/").filter(Boolean);
  if (kind === "skill" && parts.length >= 2) {
    return parts[parts.length - 2]!;
  }
  const fileName = parts[parts.length - 1] ?? pluginRelativePath;
  const stem = fileName.endsWith(".md") ? fileName.slice(0, -3) : fileName;
  if (stem.startsWith("_issue-tracker-")) {
    return stem.slice("_issue-tracker-".length);
  }
  if (stem.startsWith("issue-tracker-")) {
    return stem.slice("issue-tracker-".length);
  }
  return stem;
}

export function firstSentence(description: string): string {
  const sentence = /^.+?\./.exec(description);
  return sentence ? sentence[0] : description;
}
