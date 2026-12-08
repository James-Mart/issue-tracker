#!/usr/bin/env node
// One-time setup: npm link in this plugin's app/ directory, then invoke as
// `issue <verb>` — see SPEC CLI invariants
// (/root/.cursor/plugins/local/issue-tracker/app).
//
// Runs the prebuilt CLI bundle in app/.cli-bundle/, rebuilding it when missing
// or stale. Falls back to running cli.ts from source via tsx if the build fails,
// so compile errors surface directly, or if another invocation is building it.
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureCliBundle } from "./cli-bundle.mjs";

const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));

async function loadCliModule(entry) {
  if (entry.runtime === "bundle") {
    const require = createRequire(import.meta.url);
    return require(entry.bundlePath);
  }
  const { register } = await import("tsx/esm/api");
  register({ tsconfig: join(appDir, "tsconfig.json") });
  return import("../cli.ts");
}

const entry = await ensureCliBundle({ appDir });
const mod = await loadCliModule(entry);
await mod.runCliMain();
