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
  readonly openPhases = new Set<MeteredPhase>();
  readonly spans: TraceDetailSpan[] = [];
  readonly originMs: number;

  constructor(originMs = performance.now()) {
    this.originMs = originMs;
  }
}

const activeMeters = new AsyncLocalStorage<TraceMeter>();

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
  const meter = activeMeters.getStore();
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
  const meter = activeMeters.getStore();
  if (meter) meter.storeSize = issueRecords;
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

type Counter = "fileOps" | "launches";

// Set while a counted call is on the stack, so a counted export that calls
// another (e.g. `exec` calls the exported `execFile`) counts once.
const inCountedCall: Record<Counter, boolean> = { fileOps: false, launches: false };

const COPIED_FUNCTION_KEYS = new Set<string | symbol>(["length", "name", "prototype"]);

function countCalls(target: object, key: string, counter: Counter): void {
  const original: unknown = Reflect.get(target, key);
  if (typeof original !== "function") {
    throw new Error(`cannot meter "${key}": not a function on its module`);
  }
  const counted = function (this: unknown, ...args: unknown[]): unknown {
    if (inCountedCall[counter]) return Reflect.apply(original, this, args);
    const meter = activeMeters.getStore();
    if (!meter) return Reflect.apply(original, this, args);
    meter[counter] += 1;
    inCountedCall[counter] = true;
    const startedAt = counter === "launches" ? performance.now() : 0;
    try {
      return Reflect.apply(original, this, args);
    } finally {
      inCountedCall[counter] = false;
      if (counter === "launches") {
        const durationMs = performance.now() - startedAt;
        const raw = typeof args[0] === "string" ? args[0] : String(args[0] ?? "");
        const command =
          key === "exec" || key === "execSync" ? raw.trim().split(/\s+/, 1)[0] : raw;
        meter.spans.push({
          name: "launch",
          offsetMs: recordedMs(startedAt - meter.originMs),
          durationMs: recordedMs(durationMs),
          attrs: { launcher: key, command },
        });
      }
    }
  };
  // Keep attached members such as `realpathSync.native` and promisify hooks.
  for (const prop of Reflect.ownKeys(original)) {
    if (COPIED_FUNCTION_KEYS.has(prop)) continue;
    Object.defineProperty(counted, prop, Object.getOwnPropertyDescriptor(original, prop)!);
  }
  Reflect.set(target, key, counted);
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
    countCalls(fs, operation, "fileOps");
    countCalls(fs, `${operation}Sync`, "fileOps");
    countCalls(fs.promises, operation, "fileOps");
  }
  countCalls(fs, "existsSync", "fileOps");
  for (const launcher of LAUNCHERS) countCalls(childProcess, launcher, "launches");
  syncBuiltinESMExports();
}
