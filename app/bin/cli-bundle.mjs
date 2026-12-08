import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_BUNDLE_DIR_NAME = ".cli-bundle";
export const BUNDLE_FILENAME = "cli.cjs";
export const MANIFEST_FILENAME = "manifest.json";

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

/** Resolve the bundle directory, bundle file, and manifest paths for an app checkout. */
export function bundlePaths(
  appDir,
  bundleDir = join(appDir, DEFAULT_BUNDLE_DIR_NAME),
) {
  return {
    bundleDir,
    bundlePath: join(bundleDir, BUNDLE_FILENAME),
    manifestPath: join(bundleDir, MANIFEST_FILENAME),
  };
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

  const token = `${process.pid}.${randomBytes(6).toString("hex")}`;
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

/**
 * Return a fresh bundle path, rebuilding when missing or stale. When a rebuild
 * fails, return `{ runtime: "source", error }` so the caller runs from source
 * via tsx and reports the compile error.
 */
export async function ensureCliBundle(options) {
  const paths = bundlePaths(options.appDir, options.bundleDir);
  if (isBundleFresh(paths)) {
    return { runtime: "bundle", bundlePath: paths.bundlePath, rebuilt: false };
  }
  try {
    await buildCliBundle(options);
    return { runtime: "bundle", bundlePath: paths.bundlePath, rebuilt: true };
  } catch (error) {
    // Any rebuild failure intentionally falls back to running from source via
    // tsx so compile diagnostics surface directly and an unbuildable cache
    // never blocks the CLI; `error` is returned for callers that inspect it.
    return { runtime: "source", error };
  }
}
