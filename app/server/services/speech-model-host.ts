import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describeChildExit, TYPE_STRIPPED_EXEC_ARGV } from "./forked-child.js";
import type { SpeechEvent, SpeechRequest } from "./speech-model-child.js";

const SPEECH_CHILD_ENTRY = fileURLToPath(
  new URL("./speech-model-child.ts", import.meta.url),
);

const SPEECH_MODEL_IDLE_MS = 10 * 60 * 1000;

function startSpeechChild(modelDir: string): ChildProcess {
  return fork(SPEECH_CHILD_ENTRY, [modelDir], {
    execArgv: TYPE_STRIPPED_EXEC_ARGV,
    serialization: "advanced",
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
}

type Settlers<T> = {
  resolve: (value: T) => void;
  reject: (err: Error) => void;
};

class SpeechChild {
  /** Settles when the model has loaded, or rejects when loading fails or the child exits first. */
  readonly ready: Promise<void>;
  private settleReady!: Settlers<void>;
  private readonly pending = new Map<number, Settlers<string>>();
  private nextId = 1;
  private retired = false;
  private ended = false;

  constructor(
    private readonly child: ChildProcess,
    private readonly onEnd: () => void,
  ) {
    this.ready = new Promise((resolve, reject) => {
      this.settleReady = { resolve, reject };
    });
    child.on("message", (event: SpeechEvent) => {
      this.deliver(event);
    });
    child.once("exit", (exitCode, signal) => {
      this.end(`exited (${describeChildExit(exitCode, signal)})`);
    });
    child.on("error", (err) => {
      this.end(`failed (${err.message})`);
    });
  }

  transcribe(samples: Float32Array, sampleRate: number): Promise<string> {
    if (this.ended) {
      return Promise.reject(
        new Error("speech model process exited before transcription"),
      );
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const request: SpeechRequest = { type: "transcribe", id, samples, sampleRate };
      this.child.send(request, (err) => {
        if (err && this.pending.delete(id)) {
          reject(new Error(`speech model process unreachable: ${err.message}`));
        }
      });
    });
  }

  /** End the child without reporting its exit as unexpected. */
  retire(): void {
    this.retired = true;
    if (this.child.connected) this.child.disconnect();
  }

  private deliver(event: SpeechEvent): void {
    // Node may deliver IPC messages still queued after the exit event; by then
    // `end` has already settled everything they would answer.
    if (this.ended) return;
    switch (event.type) {
      case "ready":
        this.settleReady.resolve();
        return;
      case "load-failed":
        this.settleReady.reject(
          new Error(`Failed to construct ASR OfflineRecognizer: ${event.message}`),
        );
        return;
      case "result":
        this.takePending(event.id).resolve(event.text);
        return;
      case "error":
        this.takePending(event.id).reject(new Error(event.message));
        return;
    }
  }

  private takePending(id: number): Settlers<string> {
    const pending = this.pending.get(id)!;
    this.pending.delete(id);
    return pending;
  }

  private end(reason: string): void {
    if (this.ended) return;
    this.ended = true;
    this.settleReady.reject(new Error(`speech model process ${reason} while loading`));
    const inFlight = [...this.pending.values()];
    this.pending.clear();
    for (const pending of inFlight) {
      pending.reject(new Error(`speech model process ${reason} during transcription`));
    }
    if (!this.retired) console.warn(`speech model process ${reason}`);
    this.onEnd();
  }
}

/**
 * Runs the speech model in a child process started by the first request.
 * The child exits once no request has arrived for ten minutes; the next
 * request starts a new one. A child that dies fails the transcriptions it held.
 */
export class SpeechModelHost {
  private current: Promise<SpeechChild> | null = null;
  private activeRequests = 0;
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(private readonly resolveModelDir: () => Promise<string>) {}

  /** Resolve once the model is loaded and ready to transcribe. */
  warm(): Promise<void> {
    return this.serve((child) => child.ready);
  }

  /** Transcribe mono float32 samples in [-1, 1], waiting for the model to load first. */
  transcribe(samples: Float32Array, sampleRate: number): Promise<string> {
    return this.serve(async (child) => {
      await child.ready;
      return child.transcribe(samples, sampleRate);
    });
  }

  private async serve<T>(work: (child: SpeechChild) => Promise<T>): Promise<T> {
    this.activeRequests += 1;
    this.clearIdleTimer();
    try {
      this.current ??= this.spawnChild();
      return await work(await this.current);
    } finally {
      this.activeRequests -= 1;
      if (this.activeRequests === 0 && this.current) {
        this.idleTimer = setTimeout(() => {
          this.idleTimer = null;
          void this.retireCurrent();
        }, SPEECH_MODEL_IDLE_MS);
      }
    }
  }

  private spawnChild(): Promise<SpeechChild> {
    const starting: Promise<SpeechChild> = this.resolveModelDir().then(
      (modelDir) =>
        new SpeechChild(startSpeechChild(modelDir), () => {
          if (this.current === starting) this.current = null;
        }),
    );
    starting.catch(() => {
      if (this.current === starting) this.current = null;
    });
    return starting;
  }

  private async retireCurrent(): Promise<void> {
    const current = this.current;
    if (!current) return;
    this.current = null;
    (await current).retire();
  }

  private clearIdleTimer(): void {
    if (!this.idleTimer) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}
