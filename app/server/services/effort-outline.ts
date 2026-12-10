import { spawnSync } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { IssueError } from "./errors.js";
import { effortOutlineDir, requireEffortDirectory } from "./effort-store.js";
import { serialize } from "./issues.js";
import { replaceFileAtomically, withIssuesStoreLock } from "./issues-store-lock.js";
import {
  assertNoPendingOutlineDraft,
  describeOutlineDraftOwner,
  draftMatchesSavedBody,
  outlineDraftPath,
} from "./outline-draft-store.js";

/** Saved outline bodies are `outline/<n>.md`, n a positive integer. */
const OUTLINE_VERSION_FILE = /^([1-9]\d*)\.md$/;

function outlineVersionPath(effortId: string, version: number): string {
  return join(effortOutlineDir(effortId), `${version}.md`);
}

function versionOfFile(effortId: string, name: string): number | undefined {
  const match = OUTLINE_VERSION_FILE.exec(name);
  if (!match) return undefined;
  const version = Number(match[1]);
  if (!Number.isSafeInteger(version)) {
    throw new IssueError(
      "validation",
      `effort "${effortId}" has an outline version that is not a safe integer`,
    );
  }
  return version;
}

/** Saved version numbers, oldest first. Missing files are omitted. */
function savedVersionNumbers(effortId: string): number[] {
  const dir = effortOutlineDir(effortId);
  if (!existsSync(dir)) return [];
  const versions: number[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const version = versionOfFile(effortId, entry.name);
    if (version !== undefined) versions.push(version);
  }
  versions.sort((a, b) => a - b);
  return versions;
}

function latestSavedVersion(versions: number[]): number {
  return versions.length === 0 ? 0 : versions[versions.length - 1];
}

export function outlineVersionExists(effortId: string): boolean {
  return savedVersionNumbers(effortId).length > 0;
}

/** Latest saved version, or undefined while the Effort has no outline. */
export function latestOutlineVersionIfAny(effortId: string): number | undefined {
  const latest = latestSavedVersion(savedVersionNumbers(effortId));
  return latest < 1 ? undefined : latest;
}

/** Latest saved version. An Effort with no outline is refused. */
export function latestOutlineVersion(effortId: string): number {
  const latest = latestSavedVersion(savedVersionNumbers(effortId));
  if (latest < 1) {
    throw new IssueError("not_found", `effort "${effortId}" has no outline`);
  }
  return latest;
}

/** Latest saved outline on an Effort detail. Absent until version 1 exists. */
export type EffortOutline = {
  version: number;
  body: string;
  versions: number[];
};

/** Latest body plus every saved version number. Undefined while there is no outline. */
export function effortOutlineSummary(effortId: string): EffortOutline | undefined {
  return withSavedVersions(effortId, (versions) => {
    const latest = latestSavedVersion(versions);
    if (latest < 1) return undefined;
    return {
      version: latest,
      body: readSavedBody(effortId, latest, latest),
      versions,
    };
  });
}

function readSavedBody(effortId: string, version: number, latest: number): string {
  if (latest < 1) {
    throw new IssueError("not_found", `effort "${effortId}" has no outline`);
  }
  if (version > latest) {
    throw new IssueError(
      "not_found",
      `effort "${effortId}" has no outline version ${version} (latest is ${latest})`,
    );
  }
  const path = outlineVersionPath(effortId, version);
  if (!existsSync(path)) {
    throw new IssueError(
      "not_found",
      `effort "${effortId}" has no outline version ${version}`,
    );
  }
  return readFileSync(path, "utf8");
}

function writeNextVersion(effortId: string, latest: number, body: string): number {
  const version = latest + 1;
  const path = outlineVersionPath(effortId, version);
  mkdirSync(dirname(path), { recursive: true });
  replaceFileAtomically(path, body);
  return version;
}

/** Positive outline version, or a validation error when `raw` is not one. */
export function parseEffortOutlineVersion(raw: string): number {
  const invalid = () =>
    new IssueError("validation", `version must be a positive integer (got ${JSON.stringify(raw)})`);
  if (!/^[1-9]\d*$/.test(raw)) throw invalid();
  const version = Number(raw);
  if (!Number.isSafeInteger(version)) throw invalid();
  return version;
}

function withSavedVersions<T>(effortId: string, read: (versions: number[]) => T): T {
  return withIssuesStoreLock(() => {
    requireEffortDirectory(effortId);
    return read(savedVersionNumbers(effortId));
  }, "read");
}

/**
 * Save the next outline body. The same text keeps the current version.
 * A held draft refuses the save.
 */
export function saveOutline(
  effortId: string,
  markdown: string,
): Promise<{ version: number }> {
  return serialize(() => {
    requireEffortDirectory(effortId);
    assertNoPendingOutlineDraft(
      outlineDraftPath(effortId),
      (draft) =>
        `effort "${effortId}" outline save refused: ${describeOutlineDraftOwner(draft)} has an open draft (issue effort outline draft)`,
    );
    const versions = savedVersionNumbers(effortId);
    const latest = latestSavedVersion(versions);
    if (latest > 0 && readSavedBody(effortId, latest, latest) === markdown) {
      return { version: latest };
    }
    return { version: writeNextVersion(effortId, latest, markdown) };
  });
}

/**
 * Save the pending draft's body as the next version. A body that
 * matches the latest saved one is refused. The caller holds the store write.
 */
export function saveDraftAsOutlineVersion(effortId: string, draft: string): number {
  const latest = latestOutlineVersion(effortId);
  if (readSavedBody(effortId, latest, latest) === draft) {
    throw draftMatchesSavedBody(effortId);
  }
  return writeNextVersion(effortId, latest, draft);
}

/** Body `issue effort outline view` prints. Omitted version is the latest. */
export function outlineForView(
  effortId: string,
  versionRaw?: string | number,
): { version: number; body: string } {
  return withSavedVersions(effortId, (versions) => {
    const latest = latestSavedVersion(versions);
    const version =
      versionRaw === undefined
        ? latest
        : typeof versionRaw === "number"
          ? versionRaw
          : parseEffortOutlineVersion(versionRaw);
    return { version, body: readSavedBody(effortId, version, latest) };
  });
}

/** Version numbers `issue effort outline versions` prints, oldest first. */
export function outlineVersionNumbers(effortId: string): number[] {
  return withSavedVersions(effortId, (versions) => versions);
}

/** Unified diff `issue effort outline diff` prints. */
export function outlineDiff(effortId: string, from: number, to: number): string {
  return withSavedVersions(effortId, (versions) => {
    const latest = latestSavedVersion(versions);
    return diffOutlineBodies(
      from,
      readSavedBody(effortId, from, latest),
      to,
      readSavedBody(effortId, to, latest),
    );
  });
}

/** Unified diff of outline body `fromVersion` against `toVersion`. */
function diffOutlineBodies(
  fromVersion: number,
  fromBody: string,
  toVersion: number,
  toBody: string,
): string {
  const dir = mkdtempSync(join(tmpdir(), "outline-diff-"));
  try {
    const fromPath = join(dir, "from");
    const toPath = join(dir, "to");
    writeFileSync(fromPath, fromBody);
    writeFileSync(toPath, toBody);
    const result = spawnSync(
      "diff",
      [
        "-u",
        "--label",
        `version/${fromVersion}`,
        "--label",
        `version/${toVersion}`,
        fromPath,
        toPath,
      ],
      { encoding: "utf8" },
    );
    if (result.error) throw result.error;
    if (result.status !== 0 && result.status !== 1) {
      throw new Error(result.stderr || "diff failed");
    }
    return result.stdout ?? "";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
