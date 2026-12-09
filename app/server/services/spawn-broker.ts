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
    private readonly broker: SpawnBroker,
    private readonly id: number,
    pipeStdin: boolean,
  ) {
    super();
    this.stdin = pipeStdin
      ? new Writable({
          write: (data: Buffer, _encoding, callback) => {
            broker.send({ type: "stdin", id, data }, callback);
          },
          final: (callback) => {
            broker.send({ type: "stdin-end", id }, callback);
          },
        })
      : null;
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    if (this.closed) return false;
    this.broker.send({ type: "kill", id: this.id, signal });
    return true;
  }

  /** Keep the server process alive while this program runs (the default). */
  ref(): void {
    if (this.held || this.closed) return;
    this.held = true;
    this.broker.hold(1);
  }

  unref(): void {
    if (!this.held) return;
    this.held = false;
    this.broker.hold(-1);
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
        this.unref();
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
}

/** A long-lived small child process that launches `git` and `gh` for the server. */
export class SpawnBroker {
  private readonly child: ChildProcess;
  private readonly processes = new Map<number, BrokerProcess>();
  private nextId = 1;
  private heldCount = 0;

  constructor() {
    this.child = fork(BROKER_ENTRY, [], {
      execArgv: BROKER_EXEC_ARGV,
      serialization: "advanced",
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    this.child.on("message", (event: BrokerEvent) => {
      const proc = this.processes.get(event.id)!;
      if (event.type === "close") this.processes.delete(event.id);
      proc.receive(event);
    });
    this.hold(0);
  }

  /** Launch `program` in the broker; many launches may be in flight at once. */
  launch(request: BrokerLaunch): BrokerProcess {
    const id = this.nextId++;
    const proc = new BrokerProcess(this, id, request.stdin);
    this.processes.set(id, proc);
    this.hold(1);
    this.send({ type: "launch", id, ...request });
    return proc;
  }

  send(request: BrokerRequest, callback?: (err: Error | null) => void): void {
    this.child.send(request, callback);
  }

  /** The IPC channel keeps the server alive only while some held program runs. */
  hold(delta: number): void {
    this.heldCount += delta;
    if (this.heldCount > 0) {
      this.child.ref();
      this.child.channel?.ref();
    } else {
      this.child.unref();
      this.child.channel?.unref();
    }
  }

  stop(): void {
    this.child.kill();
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
