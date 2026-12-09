// Spawn broker entry. Runs under Node's type stripping, not the server's
// loader, so it imports node builtins only and uses erasable syntax only.
import { spawn, type ChildProcess } from "node:child_process";

export type BrokerLaunch = {
  program: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin: boolean;
};

export type BrokerRequest =
  | ({ type: "launch"; id: number } & BrokerLaunch)
  | { type: "stdin"; id: number; data: Buffer }
  | { type: "stdin-end"; id: number }
  | { type: "kill"; id: number; signal: NodeJS.Signals | number | undefined };

export type BrokerEvent =
  | { type: "stdout" | "stderr"; id: number; data: Buffer }
  | { type: "error"; id: number; code: string | undefined; message: string }
  | {
      type: "close";
      id: number;
      code: number | null;
      signal: NodeJS.Signals | null;
    };

const BROKER_PROGRAMS = new Set(["git", "gh"]);

const children = new Map<number, ChildProcess>();

function send(event: BrokerEvent): void {
  process.send!(event);
}

function launch(request: Extract<BrokerRequest, { type: "launch" }>): void {
  const { id, program } = request;
  if (!BROKER_PROGRAMS.has(program)) {
    send({
      type: "error",
      id,
      code: undefined,
      message: `spawn broker refuses to launch "${program}"; it launches only git and gh`,
    });
    send({ type: "close", id, code: null, signal: null });
    return;
  }
  const child = spawn(program, request.args, {
    cwd: request.cwd,
    env: request.env,
    stdio: [request.stdin ? "pipe" : "ignore", "pipe", "pipe"],
  });
  children.set(id, child);
  // EPIPE after the program exits early; its close event reports the exit.
  child.stdin?.on("error", () => {});
  child.stdout!.on("data", (data: Buffer) => {
    send({ type: "stdout", id, data });
  });
  child.stderr!.on("data", (data: Buffer) => {
    send({ type: "stderr", id, data });
  });
  child.on("error", (err: NodeJS.ErrnoException) => {
    send({ type: "error", id, code: err.code, message: err.message });
  });
  child.on("close", (code, signal) => {
    children.delete(id);
    send({ type: "close", id, code, signal });
  });
}

// Requests for an id whose program already closed are dropped: the server may
// write, end, or kill while that close event is still on its way.
process.on("message", (request: BrokerRequest) => {
  switch (request.type) {
    case "launch":
      launch(request);
      return;
    case "stdin":
      children.get(request.id)?.stdin?.write(request.data);
      return;
    case "stdin-end":
      children.get(request.id)?.stdin?.end();
      return;
    case "kill":
      children.get(request.id)?.kill(request.signal);
      return;
  }
});

// The broker lives exactly as long as the server's IPC channel, so terminal
// signals aimed at the process group leave it to finish the server's shutdown.
process.on("SIGINT", () => {});
process.on("SIGTERM", () => {});
process.on("disconnect", () => {
  for (const child of children.values()) child.kill();
  process.exit(0);
});
