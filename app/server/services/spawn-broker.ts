import { fork, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { installGhSpawner } from "./delivery.js";
import { installGitSpawner, type GitSpawner } from "./git-read.js";
import { installGitWriteSpawner } from "./git-write.js";
import type {
  BrokerEvent,
  BrokerLaunch,
  BrokerRequest,
} from "./spawn-broker-child.js";
import type { SpawnedProcess } from "./spawned-process.js";

const BROKER_ENTRY = fileURLToPath(
  new URL("./spawn-broker-child.ts", import.meta.url),
);

// Explicit `execArgv` keeps the server's tsx loader out of the broker.
const BROKER_EXEC_ARGV = [
  "--experimental-strip-types",
  "--disable-warning=ExperimentalWarning",
];

const GIT_FLAGS_WITH_VALUE = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
]);

export type BrokerRestartInfo = {
  at: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
};

export type BrokerRestartListener = (info: BrokerRestartInfo) => void;

const restartListeners = new Set<BrokerRestartListener>();

/** Subscribe to broker restart notifications; returns an unsubscribe callback. */
export function onBrokerRestart(listener: BrokerRestartListener): () => void {
  restartListeners.add(listener);
  return () => {
    restartListeners.delete(listener);
  };
}

function notifyBrokerRestart(info: BrokerRestartInfo): void {
  for (const listener of [...restartListeners]) {
    try {
      listener(info);
    } catch (err) {
      console.error("spawn broker restart listener failed:", err);
    }
  }
}

function describeCommand(program: string, args: string[]): string {
  let i = 0;
  if (program === "git") {
    while (i < args.length) {
      const arg = args[i]!;
      if (GIT_FLAGS_WITH_VALUE.has(arg)) {
        i += 2;
        continue;
      }
      if (arg.startsWith("-")) {
        i += 1;
        continue;
      }
      break;
    }
  }
  const subcommand = args[i];
  return subcommand && !subcommand.startsWith("-")
    ? `${program} ${subcommand}`
    : program;
}

function formatBrokerExit(
  exitCode: number | null,
  signal: NodeJS.Signals | null,
): string {
  if (exitCode !== null) return `code ${exitCode}`;
  if (signal !== null) return `signal ${signal}`;
  return "unknown status";
}

function isExpectedBrokerTeardownError(err: Error): boolean {
  const code = (err as NodeJS.ErrnoException).code;
  return code === "ERR_IPC_CHANNEL_CLOSED" || code === "EPIPE";
}

class BrokerChild {
  private readonly processes = new Map<number, BrokerProcess>();
  private heldCount = 0;

  private constructor(readonly child: ChildProcess) {
    this.syncHold();
  }

  static start(
    isStopped: () => boolean,
    onExit: (
      instance: BrokerChild,
      exitCode: number | null,
      signal: NodeJS.Signals | null,
    ) => void,
  ): BrokerChild {
    const child = fork(BROKER_ENTRY, [], {
      execArgv: BROKER_EXEC_ARGV,
      serialization: "advanced",
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    const instance = new BrokerChild(child);
    child.on("message", (event: BrokerEvent) => {
      instance.deliver(event);
    });
    child.on("error", (err) => {
      // Errors after stop() or from a closed IPC channel are expected during
      // broker shutdown and restart teardown; log unexpected fork errors.
      if (isStopped() || isExpectedBrokerTeardownError(err)) return;
      console.error("spawn broker child error:", err);
    });
    child.once("exit", (exitCode, signal) => {
      onExit(instance, exitCode, signal);
    });
    return instance;
  }

  launch(id: number, request: BrokerLaunch): BrokerProcess {
    const proc = new BrokerProcess(
      this,
      id,
      describeCommand(request.program, request.args),
      request.stdin,
    );
    this.processes.set(id, proc);
    this.hold(1);
    this.send({ type: "launch", id, ...request });
    return proc;
  }

  send(request: BrokerRequest, callback?: (err: Error | null) => void): void {
    // A closed IPC channel is expected during broker teardown; the child's exit
    // event fails in-flight processes with the broker-exit error, so complete
    // the write callback cleanly rather than surfacing a raw IPC error.
    if (!this.child.connected) {
      callback?.(null);
      return;
    }
    this.child.send(request, (err) => {
      if (!err || isExpectedBrokerTeardownError(err)) {
        callback?.(null);
        return;
      }
      if (callback) {
        callback(err);
        return;
      }
      console.error("spawn broker IPC send failed:", err);
    });
  }

  /** The IPC channel keeps the server alive only while some held program runs. */
  hold(delta: number): void {
    this.heldCount += delta;
    this.syncHold();
  }

  failInFlight(errorFor: (proc: BrokerProcess) => Error): void {
    const inFlight = [...this.processes.values()];
    this.processes.clear();
    for (const proc of inFlight) {
      proc.fail(errorFor(proc));
    }
  }

  disconnect(): void {
    if (this.child.connected) {
      this.child.disconnect();
    } else if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill("SIGKILL");
    }
  }

  private deliver(event: BrokerEvent): void {
    const proc = this.processes.get(event.id);
    // IPC messages still queued when stop() or exit clears the map are ignored.
    if (!proc) return;
    if (event.type === "close") this.processes.delete(event.id);
    proc.receive(event);
  }

  private syncHold(): void {
    if (this.heldCount > 0) {
      this.child.ref();
      this.child.channel?.ref();
    } else {
      this.child.unref();
      this.child.channel?.unref();
    }
  }
}

/**
 * One program the broker launched. Besides `SpawnedProcess` it offers the
 * `ref`/`unref` and `exit` event of the `ChildProcess` it stands for.
 */
export class BrokerProcess extends EventEmitter implements SpawnedProcess {
  readonly stdout = new Readable({ read() {} });
  readonly stderr = new Readable({ read() {} });
  readonly stdin: Writable | null;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  private closed = false;
  private held = true;

  constructor(
    private readonly brokerChild: BrokerChild,
    private readonly id: number,
    readonly command: string,
    pipeStdin: boolean,
  ) {
    super();
    this.stdin = pipeStdin
      ? new Writable({
          write: (data: Buffer, _encoding, callback) => {
            // Writes can race with broker close/fail; Node requires completing
            // the Writable callback without error when discarding.
            if (this.closed) {
              callback();
              return;
            }
            brokerChild.send({ type: "stdin", id, data }, callback);
          },
          final: (callback) => {
            // Finalization can race with broker close/fail; complete cleanly.
            if (this.closed) {
              callback();
              return;
            }
            brokerChild.send({ type: "stdin-end", id }, callback);
          },
        })
      : null;
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    if (this.closed) return false;
    this.brokerChild.send({ type: "kill", id: this.id, signal });
    return true;
  }

  /** Keep the server process alive while this program runs (the default). */
  ref(): void {
    if (this.held || this.closed) return;
    this.held = true;
    this.brokerChild.hold(1);
  }

  unref(): void {
    if (!this.held) return;
    this.held = false;
    this.brokerChild.hold(-1);
  }

  receive(event: BrokerEvent): void {
    switch (event.type) {
      case "stdout":
        this.stdout.push(event.data);
        return;
      case "stderr":
        this.stderr.push(event.data);
        return;
      case "error":
        this.emit(
          "error",
          Object.assign(new Error(event.message), { code: event.code }),
        );
        return;
      case "close":
        this.complete(event.code, event.signal);
        return;
    }
  }

  fail(err: Error): void {
    this.complete(null, null, err);
  }

  private complete(
    exitCode: number | null,
    signal: NodeJS.Signals | null,
    error?: Error,
  ): void {
    this.unref();
    this.closed = true;
    this.exitCode = exitCode;
    this.signalCode = signal;
    this.stdout.push(null);
    this.stderr.push(null);
    if (error) this.emit("error", error);
    this.emit("exit", exitCode, signal);
    this.emit("close", exitCode, signal);
  }
}

/** A long-lived small child process that launches `git` and `gh` for the server, restarting if it exits. */
export class SpawnBroker {
  private current: BrokerChild;
  private nextId = 1;
  private stopped = false;

  constructor() {
    this.current = this.spawnChild();
  }

  /** Launch `program` in the broker; many launches may be in flight at once. */
  launch(request: BrokerLaunch): BrokerProcess {
    if (this.stopped) {
      throw new Error("spawn broker is stopped");
    }
    return this.current.launch(this.nextId++, request);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const instance = this.current;
    instance.failInFlight(
      (proc) => new Error(`spawn broker stopped during ${proc.command}`),
    );
    instance.disconnect();
  }

  private spawnChild(): BrokerChild {
    return BrokerChild.start(
      () => this.stopped,
      (instance, exitCode, signal) => {
        this.handleChildExit(instance, exitCode, signal);
      },
    );
  }

  private handleChildExit(
    instance: BrokerChild,
    exitCode: number | null,
    signal: NodeJS.Signals | null,
  ): void {
    if (this.stopped) return;

    const exitReason = formatBrokerExit(exitCode, signal);
    this.current = this.spawnChild();
    console.warn(
      `spawn broker exited (${exitReason}); restarted (pid ${this.current.child.pid ?? "unknown"})`,
    );
    notifyBrokerRestart({
      at: new Date().toISOString(),
      exitCode,
      signal,
    });
    instance.failInFlight(
      (proc) =>
        new Error(`spawn broker exited (${exitReason}) during ${proc.command}`),
    );
  }
}

/**
 * Start the spawn broker and route every server git read, git write, and `gh`
 * launch through it. Until this runs, those seams launch directly, which is
 * what the CLI and the unit suite use.
 */
export function installBrokerSpawners(): SpawnBroker {
  const broker = new SpawnBroker();
  const spawner: GitSpawner = (program, args, options) =>
    broker.launch({
      program,
      args,
      cwd: options.cwd,
      env: options.env,
      stdin: options.stdio?.[0] === "pipe",
    });
  installGitSpawner(spawner);
  installGitWriteSpawner(spawner);
  installGhSpawner(spawner);
  return broker;
}
