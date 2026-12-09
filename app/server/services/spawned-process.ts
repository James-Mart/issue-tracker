import type { Readable, Writable } from "node:stream";

/**
 * The part of a `ChildProcess` that git and gh callers use. A direct
 * `spawn` and a spawn broker launch both return one.
 */
export interface SpawnedProcess<Stdin extends Writable | null = Writable | null> {
  readonly stdin: Stdin;
  readonly stdout: Readable;
  readonly stderr: Readable;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  on(event: "error", listener: (err: NodeJS.ErrnoException) => void): this;
  on(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): this;
  once(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): this;
}
