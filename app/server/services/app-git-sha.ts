import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pluginDir } from "../config.js";
import { resolveWorktreeGitDir } from "./checkout-git-dir.js";

let cachedSha: string | null | undefined;

/**
 * The commit the app checkout is on, read from its git files without
 * launching git. Null when the app is not a git checkout or HEAD is unborn.
 */
export function appGitSha(): string | null {
  if (cachedSha === undefined) cachedSha = headSha(pluginDir);
  return cachedSha;
}

function headSha(checkout: string): string | null {
  const gitDir = resolveWorktreeGitDir(checkout);
  if (!gitDir) return null;
  const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
  if (!head.startsWith("ref: ")) return head;
  const ref = head.slice("ref: ".length);
  const commonDir = commonDirOf(gitDir);
  return looseRef(gitDir, ref) ?? looseRef(commonDir, ref) ?? packedRef(commonDir, ref);
}

/** A linked worktree's git dir names the shared one in `commondir`; refs live there. */
function commonDirOf(gitDir: string): string {
  const commonDir = readIfPresent(join(gitDir, "commondir"));
  return commonDir === null ? gitDir : resolve(gitDir, commonDir.trim());
}

function looseRef(gitDir: string, ref: string): string | null {
  return readIfPresent(join(gitDir, ref))?.trim() || null;
}

function packedRef(commonDir: string, ref: string): string | null {
  const packed = readIfPresent(join(commonDir, "packed-refs"));
  if (packed === null) return null;
  for (const line of packed.split("\n")) {
    const [sha, name] = line.split(" ");
    if (name === ref) return sha;
  }
  return null;
}

/** File contents, or null when git keeps no such file (a ref may be loose, packed, or unborn). */
function readIfPresent(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}
