#!/usr/bin/env -S npx tsx
// Manifest inject lint.
//
// Resolves the fresh-session injected file set for each manifest role and for
// `noRole`, and fails when an injected file carries the Read-from-disk header
// or tells its reader to Read a file already in that set.
//
// Run: `npm run lint:inject` (also part of `npm test`).

import { readFileSync } from "fs";
import { dirname, relative, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { listRoleDefinitionIds } from "../server/services/role-bodies.js";
import { readSpawnContracts } from "../server/services/role-runtime.js";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_DIR = resolve(APP_DIR, "..");

/** Installed plugin prefix cited in instruction prose. */
const INSTALLED_PLUGIN_PREFIX = "/root/.cursor/plugins/local/issue-tracker";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const HEADER_PATTERNS: readonly RegExp[] = [
  /\bAbsolute\s+path\s+for\s+this\s+file\b/i,
  /(?:\*\*Read\*\*|\b(?:read|load))\s+this\s+file\s+from\s+disk\b/i,
];

const FENCE_RE = /^[ \t]*(`{3,}|~{3,})/;
const READ_VERB = "(?<![-\\w])(?:\\*\\*Read\\*\\*|Read\\b)";
const PLUGIN_PATH_TOKEN = `\`?(${escapeRegExp(INSTALLED_PLUGIN_PREFIX)}\\/[^\\s\`'"),;>]+)\`?`;
const MARKDOWN_LINK_TOKEN = "\\[[^\\]]+\\]\\(([^)\\s]+)\\)";
const TARGET_TOKEN = `(?:${PLUGIN_PATH_TOKEN}|${MARKDOWN_LINK_TOKEN})`;
const READ_DIRECT_RE = new RegExp(
  `${READ_VERB}[ \\t]*(?:\\r?\\n[ \\t>]*)?${TARGET_TOKEN}`,
  "gi",
);
const CONJUNCTION_TARGET_RE = new RegExp(
  `^[ \\t]*(?:\\r?\\n[ \\t>]*)?(?:(?:,[ \\t]*and|and|,)[ \\t]*(?:\\r?\\n[ \\t>]*)?)${TARGET_TOKEN}`,
  "i",
);
const READ_LIST_HEADER_RE = new RegExp(`${READ_VERB}[ \\t]*:[ \\t]*$`, "i");
const LIST_ITEM_PREFIX_RE = /^[ \t]*(?:[-*]|\d+\.)[ \t]+/;
const LIST_ITEM_TARGET_RE = new RegExp(
  `^[ \\t]*(?:[-*]|\\d+\\.)[ \\t]+${TARGET_TOKEN}`,
  "i",
);
const TRAILING_PUNCT_RE = /[.,)\]`"'>;]+$/;

export type InjectViolationRule = "header" | "redundantRead";

export type InjectViolation = {
  role: string | "noRole";
  file: string;
  line: number;
  rule: InjectViolationRule;
};

export type ManifestInjectTarget = {
  role: string | "noRole";
  files: string[];
  fileSet: ReadonlySet<string>;
};

/** Resolve fresh-session injected file sets for `noRole` and every manifest role. */
export function readManifestInjectTargets(
  agentsDir: string,
): ManifestInjectTarget[] {
  const roleIds = listRoleDefinitionIds(agentsDir);
  const contracts = readSpawnContracts(roleIds, agentsDir);
  const toTarget = (
    role: string | "noRole",
    rows: readonly { path: string }[],
  ): ManifestInjectTarget => {
    const files = rows.map((row) => resolve(row.path));
    return { role, files, fileSet: new Set(files) };
  };

  return [
    toTarget("noRole", contracts.noRole.inject),
    ...contracts.roles.map((entry) => toTarget(entry.id, entry.slice.inject)),
  ];
}

function lineAt(src: string, index: number): number {
  return src.slice(0, index).split(/\r?\n/).length;
}

/** Blank fenced code block lines while preserving line numbers. */
function maskFencedCode(src: string): string {
  const lines = src.split(/\r?\n/);
  let fenceChar: string | undefined;
  let fenceLen = 0;

  return lines
    .map((line) => {
      const match = FENCE_RE.exec(line);
      if (fenceChar === undefined) {
        if (match) {
          fenceChar = match[1]![0]!;
          fenceLen = match[1]!.length;
          return "";
        }
        return line;
      }
      if (
        match &&
        match[1]![0] === fenceChar &&
        match[1]!.length >= fenceLen &&
        line.trim().length === match[1]!.length
      ) {
        fenceChar = undefined;
        fenceLen = 0;
      }
      return "";
    })
    .join("\n");
}

function resolveCitedTarget(
  rawTarget: string,
  filePath: string,
  rootDir: string,
): string | undefined {
  const cleaned = rawTarget.replace(TRAILING_PUNCT_RE, "").split("#")[0]!;
  if (cleaned.length === 0) return undefined;
  const prefix = `${INSTALLED_PLUGIN_PREFIX}/`;
  if (cleaned.startsWith(prefix)) {
    return resolve(rootDir, cleaned.slice(prefix.length));
  }
  if (/^[a-z]+:/i.test(cleaned)) return undefined;
  return resolve(dirname(filePath), cleaned);
}

function isInjectedTarget(
  rawTarget: string,
  filePath: string,
  rootDir: string,
  injectedSet: ReadonlySet<string>,
): boolean {
  const resolved = resolveCitedTarget(rawTarget, filePath, rootDir);
  return resolved !== undefined && injectedSet.has(resolved);
}

function findDirectReadLines(
  masked: string,
  filePath: string,
  rootDir: string,
  injectedSet: ReadonlySet<string>,
): number[] {
  const lines: number[] = [];
  for (const match of masked.matchAll(READ_DIRECT_RE)) {
    const startIndex = match.index!;
    const rawTarget = match[1] ?? match[2]!;
    const targetOffset = match[0].lastIndexOf(rawTarget);
    if (isInjectedTarget(rawTarget, filePath, rootDir, injectedSet)) {
      lines.push(lineAt(masked, startIndex + targetOffset));
    }

    let cursor = startIndex + match[0].length;
    while (true) {
      const next = CONJUNCTION_TARGET_RE.exec(masked.slice(cursor));
      if (!next) break;
      const extraTarget = next[1] ?? next[2]!;
      const extraOffset = next[0].lastIndexOf(extraTarget);
      if (isInjectedTarget(extraTarget, filePath, rootDir, injectedSet)) {
        lines.push(lineAt(masked, cursor + extraOffset));
      }
      cursor += next[0].length;
    }
  }
  return lines;
}

function findListReadLines(
  masked: string,
  filePath: string,
  rootDir: string,
  injectedSet: ReadonlySet<string>,
): number[] {
  const hitLines: number[] = [];
  const lines = masked.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!READ_LIST_HEADER_RE.test(lines[i]!)) continue;
    let j = i + 1;
    if (j < lines.length && lines[j]!.trim() === "") j++;
    let inList = false;
    while (j < lines.length) {
      const line = lines[j]!;
      if (line.trim() === "") break;
      const itemMatch = LIST_ITEM_TARGET_RE.exec(line);
      if (itemMatch) {
        inList = true;
        if (
          isInjectedTarget(
            itemMatch[1] ?? itemMatch[2]!,
            filePath,
            rootDir,
            injectedSet,
          )
        ) {
          hitLines.push(j + 1);
        }
      } else if (LIST_ITEM_PREFIX_RE.test(line)) {
        inList = true;
      } else if (inList && /^[ \t]+/.test(line)) {
        // Indented continuation of the previous list item.
      } else {
        break;
      }
      j++;
    }
  }
  return hitLines;
}

function findRedundantReadLines(
  src: string,
  filePath: string,
  rootDir: string,
  injectedSet: ReadonlySet<string>,
): number[] {
  const masked = maskFencedCode(src);
  const hitLines = new Set<number>([
    ...findDirectReadLines(masked, filePath, rootDir, injectedSet),
    ...findListReadLines(masked, filePath, rootDir, injectedSet),
  ]);
  return [...hitLines].sort((a, b) => a - b);
}

function selfPathHeaderLine(src: string, relFile: string): number | undefined {
  const pattern = new RegExp(
    `^[ \\t]*\`${escapeRegExp(`${INSTALLED_PLUGIN_PREFIX}/${relFile}`)}\`[ \\t]*$`,
    "m",
  );
  const match = pattern.exec(src);
  return match ? lineAt(src, match.index) : undefined;
}

function findReadHeaderLine(src: string, relFile: string): number | undefined {
  const candidates: number[] = [];
  for (const re of HEADER_PATTERNS) {
    const match = re.exec(src);
    if (match) candidates.push(lineAt(src, match.index));
  }
  const selfPathLine = selfPathHeaderLine(src, relFile);
  if (selfPathLine !== undefined) candidates.push(selfPathLine);
  return candidates.length > 0 ? Math.min(...candidates) : undefined;
}

/** Collect inject lint violations across every manifest role and `noRole`. */
export function collectInjectViolations(rootDir: string): InjectViolation[] {
  const agentsDir = resolve(rootDir, "agents");
  const targets = readManifestInjectTargets(agentsDir);

  const sourceCache = new Map<string, string>();
  const readCached = (filePath: string): string => {
    let src = sourceCache.get(filePath);
    if (src === undefined) {
      src = readFileSync(filePath, "utf8");
      sourceCache.set(filePath, src);
    }
    return src;
  };

  const violations: InjectViolation[] = [];
  for (const target of targets) {
    for (const filePath of target.files) {
      const relFile = relative(rootDir, filePath);
      const src = readCached(filePath);
      const headerLine = findReadHeaderLine(src, relFile);
      if (headerLine !== undefined) {
        violations.push({
          role: target.role,
          file: relFile,
          line: headerLine,
          rule: "header",
        });
      }
      for (const line of findRedundantReadLines(
        src,
        filePath,
        rootDir,
        target.fileSet,
      )) {
        violations.push({
          role: target.role,
          file: relFile,
          line,
          rule: "redundantRead",
        });
      }
    }
  }

  return violations;
}

function runCli(rootDir: string): void {
  const violations = collectInjectViolations(rootDir);
  if (violations.length === 0) {
    console.log(
      "inject: OK — no injected file carries a Read-from-disk header or redundant Read.",
    );
    process.exit(0);
  }

  console.error(
    `inject: ${violations.length} violation(s).\n` +
      "Files injected by the capability manifest must not carry a Read-from-disk header or tell readers to Read a file in the same injected set.\n",
  );
  for (const v of violations) {
    console.error(`  [${v.role}] ${v.file}:${v.line}: ${v.rule}`);
  }
  process.exit(1);
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  runCli(ROOT_DIR);
}
