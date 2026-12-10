import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runTracedInvocation } from "./cli-span.js";
import { assertGuestBoot } from "./server/services/guest-boot.js";

// Esbuild drops an unused module from the bundle unless the entry re-exports it.
export { cliRuntime, type CliRuntime } from "./cli-runtime.js";
export { runHandedOverInvocation, startHandoverService } from "./cli-handover.js";

function handleStreamError(err: NodeJS.ErrnoException): void {
  if (err.code === "EPIPE") {
    process.exit(0);
  }
  throw err;
}

export async function runCliMain(
  argv: string[] = process.argv.slice(2),
): Promise<void> {
  assertGuestBoot();
  process.stdout.on("error", handleStreamError);
  process.stderr.on("error", handleStreamError);
  process.exit(await runTracedInvocation(argv));
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectEntry) {
  runCliMain().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
