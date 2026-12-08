export type CliRuntime = "bundle" | "source";

declare const __ISSUE_CLI_RUNTIME__: CliRuntime | undefined;

/** Whether this CLI run came from the prebuilt bundle or directly from TypeScript source. */
export function cliRuntime(): CliRuntime {
  return typeof __ISSUE_CLI_RUNTIME__ === "string"
    ? __ISSUE_CLI_RUNTIME__
    : "source";
}
