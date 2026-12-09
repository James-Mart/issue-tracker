#!/usr/bin/env -S npx tsx
// Manifest inject lint.
//
// Resolves the fresh-session injected file set for each manifest role and for
// `noRole`, and fails when an injected file carries the Read-from-disk header
// (telling callers to Read it from disk or listing its own absolute path).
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

const HEADER_PATTERNS: readonly RegExp[] = [
  /\bAbsolute\s+path\s+for\s+this\s+file\b/i,
  /(?:\*\*Read\*\*|\b(?:read|load))\s+this\s+file\s+from\s+disk\b/i,
];

export type InjectViolationRule = "header" | "redundantRead";

export type InjectViolation = {
  role: string | "noRole";
  file: string;
  line: number;
  rule: InjectViolationRule;
};

function lineAt(src: string, index: number): number {
  return src.slice(0, index).split(/\r?\n/).length;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  const roleIds = listRoleDefinitionIds(agentsDir);
  const contracts = readSpawnContracts(roleIds, agentsDir);

  const sourceCache = new Map<string, string>();
  const readCached = (filePath: string): string => {
    let src = sourceCache.get(filePath);
    if (src === undefined) {
      src = readFileSync(filePath, "utf8");
      sourceCache.set(filePath, src);
    }
    return src;
  };

  const targets: { role: string | "noRole"; files: string[] }[] = [
    { role: "noRole", files: contracts.noRole.inject.map((row) => row.path) },
    ...contracts.roles.map((entry) => ({
      role: entry.id,
      files: entry.slice.inject.map((row) => row.path),
    })),
  ];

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
    }
  }

  return violations;
}

function runCli(rootDir: string): void {
  const violations = collectInjectViolations(rootDir);
  if (violations.length === 0) {
    console.log(
      "inject: OK — no injected file carries a Read-from-disk header.",
    );
    process.exit(0);
  }

  console.error(
    `inject: ${violations.length} violation(s).\n` +
      "Files injected by the capability manifest must not carry a Read-from-disk header.\n",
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
