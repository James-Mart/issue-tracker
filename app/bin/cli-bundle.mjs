import { randomBytes } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_BUNDLE_DIR_NAME = ".cli-bundle";
export const BUNDLE_FILENAME = "cli.cjs";
export const MANIFEST_FILENAME = "manifest.json";
export const BUILD_LOCK_FILENAME = "build.lock";

const MAX_LOCK_ATTEMPTS = 3;

const SOURCE_LOADERS = {
  ".ts": "ts",
  ".tsx": "tsx",
  ".mts": "ts",
  ".cts": "ts",
  ".mjs": "js",
  ".cjs": "js",
  ".js": "js",
};

const IMPORT_META_URL_RE = /(?<![\w$])import\.meta\.url(?![\w$])/g;

/** Resolve the bundle directory, bundle file, manifest, and build lock paths for an app checkout. */
export function bundlePaths(
  appDir,
  bundleDir = join(appDir, DEFAULT_BUNDLE_DIR_NAME),
) {
  return {
    bundleDir,
    bundlePath: join(bundleDir, BUNDLE_FILENAME),
    manifestPath: join(bundleDir, MANIFEST_FILENAME),
    lockPath: join(bundleDir, BUILD_LOCK_FILENAME),
  };
}

function uniqueFileSuffix() {
  return `${process.pid}.${randomBytes(6).toString("hex")}`;
}

function statFile(path) {
  try {
    const st = statSync(path);
    if (!st.isFile()) return null;
    return { size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

function requireStatFile(path) {
  const st = statFile(path);
  if (!st) throw new Error(`bundle input missing or not a file: ${path}`);
  return st;
}

/**
 * Check whether the built CLI bundle matches every input recorded in its
 * manifest. Reads only the manifest itself and stats every recorded input.
 */
export function isBundleFresh({ bundlePath, manifestPath }) {
  if (!statFile(bundlePath)) return false;

  let raw;
  try {
    raw = readFileSync(manifestPath, "utf8");
  } catch {
    return false;
  }

  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch {
    // `.cli-bundle` is a rebuildable cache; treat a corrupt manifest as stale
    // so the caller atomically rebuilds it instead of breaking the CLI.
    return false;
  }

  if (
    !manifest ||
    !Array.isArray(manifest.inputs) ||
    manifest.inputs.length === 0
  ) {
    return false;
  }

  for (const entry of manifest.inputs) {
    if (
      !entry ||
      typeof entry.path !== "string" ||
      typeof entry.size !== "number" ||
      typeof entry.mtimeMs !== "number"
    ) {
      return false;
    }
    const current = statFile(entry.path);
    if (
      !current ||
      current.size !== entry.size ||
      current.mtimeMs !== entry.mtimeMs
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Bundle first-party CLI source into one CommonJS file with installed packages
 * left external, and atomically rename the bundle and its input manifest into
 * place. CommonJS keeps dynamic imports' external `require()` calls lazy.
 */
export async function buildCliBundle({
  appDir,
  bundleDir,
  entryPoint = "cli.ts",
  tsconfig = "tsconfig.json",
}) {
  const {
    bundleDir: outDir,
    bundlePath,
    manifestPath,
  } = bundlePaths(appDir, bundleDir);
  mkdirSync(outDir, { recursive: true });

  const tsconfigPath = join(appDir, tsconfig);
  const fixedInputs = new Map();
  for (const candidate of [
    tsconfigPath,
    join(appDir, "package-lock.json"),
    join(appDir, "package.json"),
  ]) {
    const st = statFile(candidate);
    if (st) fixedInputs.set(candidate, st);
  }

  // Record each source file's stat before reading it so a concurrent edit
  // during the build leaves the manifest stale on the next invocation.
  const sourceStats = new Map();
  const preserveImportMetaUrl = {
    name: "preserve-import-meta-url",
    setup(build) {
      build.onLoad({ filter: /\.(?:[cm]?[jt]s|tsx)$/ }, (args) => {
        sourceStats.set(args.path, requireStatFile(args.path));
        const contents = readFileSync(args.path, "utf8");
        const loader = SOURCE_LOADERS[extname(args.path)] ?? "js";
        const transformed = contents.includes("import.meta.url")
          ? contents.replace(
              IMPORT_META_URL_RE,
              JSON.stringify(pathToFileURL(args.path).href),
            )
          : contents;
        return { contents: transformed, loader };
      });
    },
  };

  const token = uniqueFileSuffix();
  const tmpBundlePath = join(outDir, `.cli.${token}.tmp.cjs`);
  const tmpManifestPath = join(outDir, `.manifest.${token}.tmp.json`);

  try {
    const esbuild = await import("esbuild");
    const result = await esbuild.build({
      absWorkingDir: appDir,
      entryPoints: [entryPoint],
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node22",
      packages: "external",
      ...(fixedInputs.has(tsconfigPath) ? { tsconfig: tsconfigPath } : {}),
      define: {
        __ISSUE_CLI_RUNTIME__: JSON.stringify("bundle"),
      },
      metafile: true,
      outfile: tmpBundlePath,
      logLevel: "silent",
      plugins: [preserveImportMetaUrl],
    });

    const byPath = new Map(fixedInputs);
    for (const relInput of Object.keys(result.metafile.inputs)) {
      const absPath = resolve(appDir, relInput);
      if (byPath.has(absPath)) continue;
      byPath.set(
        absPath,
        sourceStats.get(absPath) ?? requireStatFile(absPath),
      );
    }

    const inputs = [...byPath.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, { size, mtimeMs }]) => ({ path, size, mtimeMs }));

    writeFileSync(tmpManifestPath, JSON.stringify({ inputs }), "utf8");
    // The manifest lands last so a manifest that reads fresh never pairs with
    // the previous bundle.
    renameSync(tmpBundlePath, bundlePath);
    renameSync(tmpManifestPath, manifestPath);

    return { bundlePath, manifestPath, inputs };
  } catch (err) {
    try {
      rmSync(tmpBundlePath, { force: true });
    } catch {
      // Best-effort temp cleanup.
    }
    try {
      rmSync(tmpManifestPath, { force: true });
    } catch {
      // Best-effort temp cleanup.
    }
    throw err;
  }
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err.code === "ESRCH") return false;
    if (err.code === "EPERM") return true;
    throw err;
  }
}

/**
 * Read the build lock's raw contents and owner pid, or null when no lock
 * exists. A lock is only ever created whole, so contents without a valid pid
 * were not written by a builder and `pid` is null, marking it abandoned.
 */
function readBuildLock(lockPath) {
  let raw;
  try {
    raw = readFileSync(lockPath, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  let pid;
  try {
    pid = JSON.parse(raw).pid;
  } catch {
    pid = null;
  }
  return { raw, pid: Number.isInteger(pid) && pid > 0 ? pid : null };
}

function restoreLiveBuildLock(reapPath, lockPath) {
  try {
    linkSync(reapPath, lockPath);
  } catch (err) {
    // A third invocation took the lock in the instant it was moved aside;
    // two builders then overlap, which atomic renames keep safe.
    if (err.code !== "EEXIST") throw err;
  }
}

/**
 * Remove a lock whose owner is gone. The lock is moved aside first and checked
 * against the contents judged stale, because a racing invocation may already
 * have reaped it and taken the lock itself; that live lock is put back. Each
 * lock's contents carry a per-acquisition token, so equal contents mean the
 * same lock even when a pid is reused.
 */
function reapStaleBuildLock(lockPath, staleRaw) {
  const reapPath = `${lockPath}.${uniqueFileSuffix()}.reap`;
  try {
    renameSync(lockPath, reapPath);
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  try {
    if (readFileSync(reapPath, "utf8") !== staleRaw) {
      restoreLiveBuildLock(reapPath, lockPath);
    }
  } finally {
    rmSync(reapPath, { force: true });
  }
}

/**
 * Take the exclusive build lock beside the bundle, recording this process's
 * pid, and return its release function. Returns null when another live
 * process holds it. A lock whose owner has exited is taken over.
 */
function tryAcquireBuildLock(lockPath) {
  mkdirSync(dirname(lockPath), { recursive: true });
  const token = uniqueFileSuffix();
  const tmpPath = `${lockPath}.${token}.tmp`;
  // Linking a fully written file creates the lock atomically, so a reader never
  // sees a lock without its owner.
  writeFileSync(tmpPath, JSON.stringify({ pid: process.pid, token }), "utf8");
  try {
    for (let attempt = 0; attempt < MAX_LOCK_ATTEMPTS; attempt++) {
      try {
        linkSync(tmpPath, lockPath);
        return () => rmSync(lockPath, { force: true });
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
      }
      const lock = readBuildLock(lockPath);
      if (!lock) continue;
      if (lock.pid !== null && isProcessAlive(lock.pid)) return null;
      reapStaleBuildLock(lockPath, lock.raw);
    }
    return null;
  } finally {
    rmSync(tmpPath, { force: true });
  }
}

/**
 * Return a fresh bundle path, rebuilding when missing or stale. Only one
 * process builds at a time; while another holds the build lock, return
 * `{ runtime: "source", buildLocked: true }` so the caller runs from source
 * via tsx instead of waiting. When a rebuild fails, return
 * `{ runtime: "source", error }` so the caller runs from source and reports
 * the compile error.
 */
export async function ensureCliBundle(options) {
  const paths = bundlePaths(options.appDir, options.bundleDir);
  if (isBundleFresh(paths)) {
    return { runtime: "bundle", bundlePath: paths.bundlePath, rebuilt: false };
  }
  let releaseLock = null;
  try {
    releaseLock = tryAcquireBuildLock(paths.lockPath);
    if (!releaseLock) return { runtime: "source", buildLocked: true };
    // The previous lock holder may have finished this build after the check above.
    if (isBundleFresh(paths)) {
      return { runtime: "bundle", bundlePath: paths.bundlePath, rebuilt: false };
    }
    await buildCliBundle(options);
    return { runtime: "bundle", bundlePath: paths.bundlePath, rebuilt: true };
  } catch (error) {
    // Any rebuild failure intentionally falls back to running from source via
    // tsx so compile diagnostics surface directly and an unbuildable cache
    // never blocks the CLI; `error` is returned for callers that inspect it.
    return { runtime: "source", error };
  } finally {
    releaseLock?.();
  }
}
