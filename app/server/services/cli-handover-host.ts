import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { appDir } from "../config.js";
import { serveGitRelay } from "./git-relay.js";

// bin/cli-handover-worker.mjs exits 0 when the CLI bundle was rebuilt and
// anything else when it cannot serve yet (no fresh bundle, or another server
// holds the socket).
const RELOAD_DELAY_MS = 1_000;
const RETRY_DELAY_MS = 30_000;

/**
 * Serve read-only `issue` invocations from CLI processes on a worker thread,
 * so they reuse a warm store snapshot without running on this event loop.
 * Their read-only git is launched here, through this thread's git spawner.
 * Restarts the worker whenever it exits.
 */
export function startCliHandoverWorker(): void {
  const worker = new Worker(join(appDir, "bin", "cli-handover-worker.mjs"), {
    workerData: { appDir },
  });
  worker.unref();
  serveGitRelay(worker);
  worker.on("error", (err) => console.error("cli handover worker failed:", err));
  worker.on("exit", (code) => {
    setTimeout(startCliHandoverWorker, code === 0 ? RELOAD_DELAY_MS : RETRY_DELAY_MS).unref();
  });
}
