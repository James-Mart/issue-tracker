import { fork, type ChildProcess } from "node:child_process";

// Explicit `execArgv` keeps the server's tsx loader out of a forked entry
// that runs under Node's type stripping.
const TYPE_STRIPPED_EXEC_ARGV = [
  "--experimental-strip-types",
  "--disable-warning=ExperimentalWarning",
];

/** Fork a child entry running under Node's type stripping with structured IPC. */
export function forkTypeStrippedChild(
  entry: string,
  args: readonly string[] = [],
): ChildProcess {
  return fork(entry, args, {
    execArgv: TYPE_STRIPPED_EXEC_ARGV,
    serialization: "advanced",
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
}

/** How a child process ended, for log and error messages. */
export function describeChildExit(
  exitCode: number | null,
  signal: NodeJS.Signals | null,
): string {
  if (exitCode !== null) return `code ${exitCode}`;
  if (signal !== null) return `signal ${signal}`;
  return "unknown status";
}
