import { AsyncLocalStorage } from "node:async_hooks";
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import type { TraceDetailSpan } from "../schemas/trace.js";

export type MeteredPhase = "storeRead" | "derive";

/** `performance.now()` origin matching `performance.timeOrigin` (process start), used by CLI spans. */
export const PROCESS_START_ORIGIN_MS = 0;

/** A span duration or offset as recorded: milliseconds to one decimal. */
export function recordedMs(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/** What one traced unit of work cost, accrued while it runs. */
export class TraceMeter {
  readonly phaseMs: Record<MeteredPhase, number> = { storeRead: 0, derive: 0 };
  fileOps = 0;
  launches = 0;
  /** Issue records in the latest store read; null when the work never read the store. */
  storeSize: number | null = null;
  /** Main-thread time each launch took to start its subprocess, in launch order. */
  readonly launchBlockMs: number[] = [];
  readonly openPhases = new Set<MeteredPhase>();
  readonly spans: TraceDetailSpan[] = [];
  readonly originMs: number;
  /**
   * Set once the traced work is recorded. Work it started that is still going
   * (an agent turn, a watcher) keeps this meter in its async context, and
   * accrues nothing more.
   */
  closed = false;

  constructor(originMs = performance.now()) {
    this.originMs = originMs;
  }

  /** The child spans by start offset; a nested span is pushed before the phase enclosing it. */
  timeline(): TraceDetailSpan[] {
    return [...this.spans].sort((a, b) => a.offsetMs - b.offsetMs);
  }
}

const activeMeters = new AsyncLocalStorage<TraceMeter>();

function accruingMeter(): TraceMeter | undefined {
  const meter = activeMeters.getStore();
  return meter?.closed ? undefined : meter;
}

/** Run `work` with `meter` accruing every phase, file operation, and launch it causes. */
export function runMetered<T>(meter: TraceMeter, work: () => T): T {
  return activeMeters.run(meter, work);
}

/**
 * Time `work` as `phase` of the meter `runMetered` made active; outside a
 * metered run, `work` runs untimed. A phase re-entered while it is open
 * counts once.
 */
export function timePhase<T>(phase: MeteredPhase, work: () => T): T {
  const meter = accruingMeter();
  if (!meter || meter.openPhases.has(phase)) return work();
  meter.openPhases.add(phase);
  const startedAt = performance.now();
  const fileOpsBefore = meter.fileOps;
  const launchesBefore = meter.launches;
  try {
    return work();
  } finally {
    const durationMs = performance.now() - startedAt;
    meter.phaseMs[phase] += durationMs;
    meter.openPhases.delete(phase);
    const attrs: Record<string, unknown> = {
      fileOps: meter.fileOps - fileOpsBefore,
      launches: meter.launches - launchesBefore,
    };
    if (phase === "storeRead" && meter.storeSize !== null) {
      attrs.storeSize = meter.storeSize;
    }
    meter.spans.push({
      name: phase,
      offsetMs: recordedMs(startedAt - meter.originMs),
      durationMs: recordedMs(durationMs),
      attrs,
    });
  }
}

export function noteStoreSize(issueRecords: number): void {
  const meter = accruingMeter();
  if (meter) meter.storeSize = issueRecords;
}

// Set while a metered launch is on the stack, so a launcher that calls another
// (`exec` calls the exported `execFile`; a spawner seam calls `spawn`) counts once.
let launching = false;

/**
 * Count `launch` toward the active meter as one subprocess launch and record
 * how long it held the main thread: the whole run for a synchronous launcher,
 * the time to start the child for an asynchronous one.
 */
export function meterLaunch<T>(launcher: string, command: string, launch: () => T): T {
  const meter = accruingMeter();
  if (!meter || launching) return launch();
  meter.launches += 1;
  launching = true;
  const startedAt = performance.now();
  try {
    return launch();
  } finally {
    launching = false;
    const blockMs = recordedMs(performance.now() - startedAt);
    meter.launchBlockMs.push(blockMs);
    meter.spans.push({
      name: "launch",
      offsetMs: recordedMs(startedAt - meter.originMs),
      durationMs: blockMs,
      attrs: { launcher, command },
    });
  }
}

const FILE_OPERATIONS = [
  "access",
  "appendFile",
  "chmod",
  "copyFile",
  "cp",
  "link",
  "lstat",
  "mkdir",
  "mkdtemp",
  "open",
  "opendir",
  "readdir",
  "readFile",
  "readlink",
  "realpath",
  "rename",
  "rm",
  "rmdir",
  "stat",
  "symlink",
  "truncate",
  "unlink",
  "utimes",
  "writeFile",
] as const;

const LAUNCHERS = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const;

const COPIED_FUNCTION_KEYS = new Set<string | symbol>(["length", "name", "prototype"]);

/** Replace `target[key]` with `metered(original)`, keeping the members attached to the original. */
function wrapExport(
  target: object,
  key: string,
  metered: (original: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown,
): void {
  const original: unknown = Reflect.get(target, key);
  if (typeof original !== "function") {
    throw new Error(`cannot meter "${key}": not a function on its module`);
  }
  const wrapped = metered(original as (...args: unknown[]) => unknown);
  // Keep attached members such as `realpathSync.native` and promisify hooks.
  for (const prop of Reflect.ownKeys(original)) {
    if (COPIED_FUNCTION_KEYS.has(prop)) continue;
    Object.defineProperty(wrapped, prop, Object.getOwnPropertyDescriptor(original, prop)!);
  }
  Reflect.set(target, key, wrapped);
}

// Set while a counted file operation is on the stack, so one that calls
// another counted export counts once.
let inFileOperation = false;

function countFileOperation(target: object, key: string): void {
  wrapExport(target, key, (original) => function (this: unknown, ...args: unknown[]): unknown {
    const meter = accruingMeter();
    if (!meter || inFileOperation) return Reflect.apply(original, this, args);
    meter.fileOps += 1;
    inFileOperation = true;
    try {
      return Reflect.apply(original, this, args);
    } finally {
      inFileOperation = false;
    }
  });
}

function meterLauncher(key: (typeof LAUNCHERS)[number]): void {
  wrapExport(childProcess, key, (original) => function (this: unknown, ...args: unknown[]): unknown {
    const raw = typeof args[0] === "string" ? args[0] : String(args[0] ?? "");
    const command = key === "exec" || key === "execSync" ? raw.trim().split(/\s+/, 1)[0] : raw;
    return meterLaunch(key, command, () => Reflect.apply(original, this, args));
  });
}

let countersInstalled = false;

/**
 * Count every `node:fs` file operation (sync, callback, and promise forms) and
 * every `node:child_process` launch toward the meter active when it is made.
 * Patches the builtin modules once per process; `syncBuiltinESMExports` makes
 * ESM named imports see the counting wrappers too.
 */
export function installOperationCounters(): void {
  if (countersInstalled) return;
  countersInstalled = true;
  for (const operation of FILE_OPERATIONS) {
    countFileOperation(fs, operation);
    countFileOperation(fs, `${operation}Sync`);
    countFileOperation(fs.promises, operation);
  }
  countFileOperation(fs, "existsSync");
  for (const launcher of LAUNCHERS) meterLauncher(launcher);
  syncBuiltinESMExports();
}
