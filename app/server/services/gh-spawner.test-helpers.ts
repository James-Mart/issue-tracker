import {
  ChildProcess,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { PassThrough } from "node:stream";
import type { GhSpawner } from "./delivery.js";

export interface RecordedGhCall {
  args: string[];
  cwd: string;
}

export function mockGhChild(opts: {
  code?: number | null;
  stdout?: string;
  stderr?: string;
} = {}): ChildProcessWithoutNullStreams {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = Object.assign(new ChildProcess(), {
    stdin,
    stdout,
    stderr,
    stdio: [stdin, stdout, stderr, undefined, undefined],
  }) as ChildProcessWithoutNullStreams;

  setImmediate(() => {
    if (opts.stdout) child.stdout.emit("data", opts.stdout);
    if (opts.stderr) child.stderr.emit("data", opts.stderr);
    child.emit("close", opts.code ?? 0);
  });

  return child;
}

/**
 * Install a test `gh` spawner that records calls and defaults GraphQL calls to
 * an empty repository payload.
 */
export function installGhStub(
  setGhSpawnerForTests: (next: GhSpawner | null) => void,
  handler?: (args: string[], cwd: string) => ChildProcessWithoutNullStreams,
): RecordedGhCall[] {
  const calls: RecordedGhCall[] = [];
  const spawner: GhSpawner = (_command, args, options) => {
    calls.push({ args, cwd: options.cwd });
    return (
      handler ??
      ((next: string[]) =>
        mockGhChild(
          next[0] === "api" && next[1] === "graphql"
            ? { stdout: JSON.stringify({ data: { repository: null } }) }
            : {},
        ))
    )(args, options.cwd);
  };
  setGhSpawnerForTests(spawner);
  return calls;
}
