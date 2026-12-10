import { EventEmitter } from "node:events";
import { Readable, Writable } from "node:stream";
import type { MessagePort, Worker } from "node:worker_threads";
import { installGitSpawner, launchRelayedGit, type GitSpawner } from "./git-read.js";
import type { SpawnedProcess } from "./spawned-process.js";
import { meterLaunch } from "./trace-meter.js";

/** From a thread whose read-only git runs elsewhere, to the thread that launches it. */
export type GitRelayRequest =
  | {
      type: "git-launch";
      id: number;
      args: string[];
      cwd: string;
      env: NodeJS.ProcessEnv;
      stdin: boolean;
    }
  | { type: "git-stdin"; id: number; data: Uint8Array }
  | { type: "git-stdin-end"; id: number }
  | { type: "git-kill"; id: number; signal?: NodeJS.Signals | number };

/** Output and exit of a relayed launch, back to the thread that asked for it. */
export type GitRelayEvent =
  | { type: "git-relay-ready" }
  | { type: "git-stdout" | "git-stderr"; id: number; data: Uint8Array }
  | { type: "git-error"; id: number; message: string; code?: string }
  | { type: "git-close"; id: number; code: number | null; signal: NodeJS.Signals | null };

function isRelayMessage(message: unknown): message is { type: string } {
  return (
    typeof message === "object" &&
    message !== null &&
    typeof (message as { type?: unknown }).type === "string" &&
    (message as { type: string }).type.startsWith("git-")
  );
}

/** One relayed git process, as the thread that asked for it sees it. */
class RelayedGit extends EventEmitter implements SpawnedProcess {
  readonly stdout = new Readable({ read() {} });
  readonly stderr = new Readable({ read() {} });
  readonly stdin: Writable | null;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  private closed = false;

  constructor(
    private readonly port: MessagePort,
    private readonly id: number,
    pipeStdin: boolean,
  ) {
    super();
    this.stdin = pipeStdin
      ? new Writable({
          write: (data: Buffer, _encoding, callback) => {
            if (!this.closed) this.send({ type: "git-stdin", id, data: new Uint8Array(data) });
            callback();
          },
          final: (callback) => {
            if (!this.closed) this.send({ type: "git-stdin-end", id });
            callback();
          },
        })
      : null;
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    if (this.closed) return false;
    this.send({ type: "git-kill", id: this.id, signal });
    return true;
  }

  receive(event: Exclude<GitRelayEvent, { type: "git-relay-ready" }>): void {
    switch (event.type) {
      case "git-stdout":
        this.stdout.push(Buffer.from(event.data));
        return;
      case "git-stderr":
        this.stderr.push(Buffer.from(event.data));
        return;
      case "git-error":
        this.emit("error", Object.assign(new Error(event.message), { code: event.code }));
        return;
      case "git-close":
        this.closed = true;
        this.exitCode = event.code;
        this.signalCode = event.signal;
        this.stdout.push(null);
        this.stderr.push(null);
        this.emit("exit", event.code, event.signal);
        this.emit("close", event.code, event.signal);
        return;
    }
  }

  private send(request: GitRelayRequest): void {
    this.port.postMessage(request);
  }
}

/**
 * Launch this thread's read-only git on the thread at the other end of `port`,
 * once that thread says it serves the relay. Until then git launches as before.
 */
export function relayGitThrough(port: MessagePort): void {
  const processes = new Map<number, RelayedGit>();
  let nextId = 1;
  port.on("message", (message: unknown) => {
    if (!isRelayMessage(message)) return;
    const event = message as GitRelayEvent;
    if (event.type === "git-relay-ready") {
      installGitSpawner(spawner);
      return;
    }
    const proc = processes.get(event.id);
    if (!proc) return;
    if (event.type === "git-close") processes.delete(event.id);
    proc.receive(event);
  });
  const spawner: GitSpawner = (command, args, options) =>
    meterLaunch("relay", command, () => {
      const id = nextId++;
      const proc = new RelayedGit(port, id, options.stdio?.[0] === "pipe");
      processes.set(id, proc);
      port.postMessage({
        type: "git-launch",
        id,
        args,
        cwd: options.cwd,
        env: options.env,
        stdin: options.stdio?.[0] === "pipe",
      } satisfies GitRelayRequest);
      return proc;
    });
}

/**
 * Launch `worker`'s relayed read-only git with this thread's git spawner, and
 * kill whatever is still running when the worker exits.
 */
export function serveGitRelay(worker: Worker): void {
  const processes = new Map<number, SpawnedProcess>();
  const send = (event: GitRelayEvent) => worker.postMessage(event);
  worker.on("message", (message: unknown) => {
    if (!isRelayMessage(message)) return;
    const request = message as GitRelayRequest;
    if (request.type !== "git-launch") {
      const proc = processes.get(request.id);
      if (request.type === "git-stdin") proc?.stdin?.write(Buffer.from(request.data));
      else if (request.type === "git-stdin-end") proc?.stdin?.end();
      else proc?.kill(request.signal);
      return;
    }
    const { id } = request;
    let proc: SpawnedProcess;
    try {
      proc = launchRelayedGit(request.args, {
        cwd: request.cwd,
        env: request.env,
        stdio: request.stdin ? ["pipe", "pipe", "pipe"] : ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      send({ type: "git-error", id, message: err instanceof Error ? err.message : String(err) });
      send({ type: "git-close", id, code: null, signal: null });
      return;
    }
    processes.set(id, proc);
    proc.stdout.on("data", (data: Buffer) => send({ type: "git-stdout", id, data }));
    proc.stderr.on("data", (data: Buffer) => send({ type: "git-stderr", id, data }));
    proc.on("error", (err) => send({ type: "git-error", id, message: err.message, code: err.code }));
    proc.on("close", (code, signal) => {
      processes.delete(id);
      send({ type: "git-close", id, code, signal });
    });
  });
  worker.once("exit", () => {
    for (const proc of processes.values()) proc.kill();
    processes.clear();
  });
  send({ type: "git-relay-ready" });
}
