// Explicit `execArgv` keeps the server's tsx loader out of a forked entry
// that runs under Node's type stripping.
export const TYPE_STRIPPED_EXEC_ARGV = [
  "--experimental-strip-types",
  "--disable-warning=ExperimentalWarning",
];

/** How a child process ended, for log and error messages. */
export function describeChildExit(
  exitCode: number | null,
  signal: NodeJS.Signals | null,
): string {
  if (exitCode !== null) return `code ${exitCode}`;
  if (signal !== null) return `signal ${signal}`;
  return "unknown status";
}
