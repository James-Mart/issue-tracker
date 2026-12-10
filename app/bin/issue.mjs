#!/usr/bin/env node
// One-time setup: npm link in this plugin's app/ directory, then invoke as
// `issue <verb>` — see SPEC CLI invariants
// (/root/.cursor/plugins/local/issue-tracker/app).
//
// Runs the prebuilt CLI bundle in app/.cli-bundle/, rebuilding it when missing
// or stale. Falls back to running cli.ts from source via tsx if the build fails,
// so compile errors surface directly, or if another invocation is building it.
// Read-only commands go to the running server's CLI thread first, when one
// serves this checkout and store with the same bundle (see cli-handover.mjs).
import { createRequire, enableCompileCache } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundlePaths, ensureCliBundle } from "./cli-bundle.mjs";
import { handOver } from "./cli-handover.mjs";

const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));

// Agent shells export NODE_DISABLE_COMPILE_CACHE; this process opts back in
// for its own modules and leaves the variable as it was for its children.
function enableCliCompileCache() {
  const disabled = process.env.NODE_DISABLE_COMPILE_CACHE;
  delete process.env.NODE_DISABLE_COMPILE_CACHE;
  enableCompileCache(join(bundlePaths(appDir).bundleDir, "compile-cache"));
  if (disabled !== undefined) process.env.NODE_DISABLE_COMPILE_CACHE = disabled;
}

async function loadCliModule(entry) {
  if (entry.runtime === "bundle") {
    const require = createRequire(import.meta.url);
    return require(entry.bundlePath);
  }
  const { register } = await import("tsx/esm/api");
  register({ tsconfig: join(appDir, "tsconfig.json") });
  return import("../cli.ts");
}

function exitOnClosedPipe(err) {
  if (err.code === "EPIPE") process.exit(0);
  throw err;
}

const entry = await ensureCliBundle({ appDir });
if (entry.runtime === "bundle") {
  const handedOver = await handOver({
    appDir,
    argv: process.argv.slice(2),
    manifestPath: bundlePaths(appDir).manifestPath,
    startupMs: performance.now(),
  });
  if (handedOver) {
    process.stdout.on("error", exitOnClosedPipe);
    process.stderr.on("error", exitOnClosedPipe);
    process.stdout.write(handedOver.stdout);
    process.stderr.write(handedOver.stderr);
    process.exit(handedOver.status);
  }
}
enableCliCompileCache();
const mod = await loadCliModule(entry);
await mod.runCliMain();
