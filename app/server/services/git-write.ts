import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { IssueError } from "./errors.js";
import { gitConfigValue } from "./git-read.js";
import type { SpawnedProcess } from "./spawned-process.js";

const NETWORK_GIT_SUBCOMMANDS = new Set(["fetch", "push", "ls-remote"]);

// The same directory a user's own ssh config can name, so both share connections.
const SSH_CONTROL_DIR = join(homedir(), ".ssh", "cm");

const WRITE_GIT_SUBCOMMANDS = new Set([
  "init",
  "remote",
  "add",
  "commit",
  "push",
  "status",
  "ls-remote",
  "fetch",
  "show",
  "worktree",
  "checkout",
  "update-ref",
]);

/** Launches one git process for a write. The server installs a broker-backed one at boot. */
export type GitWriteSpawner = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => SpawnedProcess;

const defaultGitWriteSpawner: GitWriteSpawner = (command, args, options) =>
  spawn(command, args, {
    ...options,
    stdio: ["ignore", "pipe", "pipe"],
  });

let gitWriteSpawner: GitWriteSpawner = defaultGitWriteSpawner;

export function installGitWriteSpawner(spawner: GitWriteSpawner): void {
  gitWriteSpawner = spawner;
}

/** @internal Restore default spawn after tests. */
export function setGitWriteSpawnerForTests(next: GitWriteSpawner | null): void {
  gitWriteSpawner = next ?? defaultGitWriteSpawner;
}

function assertWriteGitSubcommand(args: string[]): void {
  const subcommand = args[0];
  if (!subcommand || !WRITE_GIT_SUBCOMMANDS.has(subcommand)) {
    throw new IssueError(
      "validation",
      `git subcommand "${subcommand ?? ""}" is not allowed; only listed write operations are permitted`,
    );
  }
}

/**
 * The environment for one git write. A fetch or push keeps its SSH connection
 * open for later ones to reuse, on top of the workspace's own ssh command; an
 * ssh command the environment sets is left alone.
 */
async function gitWriteEnv(args: string[], workspace: string): Promise<NodeJS.ProcessEnv> {
  if (
    !NETWORK_GIT_SUBCOMMANDS.has(args[0]!) ||
    process.env.GIT_SSH_COMMAND !== undefined ||
    process.env.GIT_SSH !== undefined
  ) {
    return process.env;
  }
  const sshCommand = (await gitConfigValue(workspace, "core.sshCommand")) ?? "ssh";
  mkdirSync(SSH_CONTROL_DIR, { recursive: true, mode: 0o700 });
  return {
    ...process.env,
    GIT_SSH_COMMAND: `${sshCommand} -o ControlMaster=auto -o "ControlPath=${SSH_CONTROL_DIR}/%n-%C" -o ControlPersist=5m -o ServerAliveInterval=30`,
  };
}

export async function runGitWrite(
  args: string[],
  workspace: string,
): Promise<string> {
  assertWriteGitSubcommand(args);
  const env = await gitWriteEnv(args, workspace);

  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const child = gitWriteSpawner("git", args, {
      cwd: workspace,
      env,
    });

    child.stdout.on("data", (chunk: Buffer | string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: Buffer | string) => {
      stderr += chunk;
    });

    child.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") {
        reject(new IssueError("git-missing", "git binary not found"));
        return;
      }
      reject(new IssueError("git-failed", err.message));
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve(stdout);
        return;
      }
      const errText = stderr.trim() || `git exited with code ${code}`;
      reject(new IssueError("git-failed", errText));
    });
  });
}

export async function initRepository(workspace: string): Promise<void> {
  await runGitWrite(["init", "-b", "main"], workspace);
}

export async function setOriginRemote(
  workspace: string,
  url: string,
): Promise<void> {
  await runGitWrite(["remote", "add", "origin", url], workspace);
}

/** Add origin or replace its URL so the configured remote is what we push to. */
export async function ensureOriginRemote(
  workspace: string,
  url: string,
): Promise<void> {
  const remotes = await runGitWrite(["remote"], workspace);
  const names = remotes
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (names.includes("origin")) {
    await runGitWrite(["remote", "set-url", "origin", url], workspace);
    return;
  }
  await runGitWrite(["remote", "add", "origin", url], workspace);
}

export async function lsRemoteOrigin(workspace: string): Promise<string> {
  return runGitWrite(["ls-remote", "origin"], workspace);
}

export async function fetchOrigin(workspace: string): Promise<void> {
  await runGitWrite(["fetch", "origin"], workspace);
}

export async function showFileAtRef(
  workspace: string,
  spec: string,
): Promise<string> {
  return runGitWrite(["show", spec], workspace);
}

export async function stageAllChanges(workspace: string): Promise<void> {
  await runGitWrite(["add", "-A"], workspace);
}

export async function commitChanges(
  workspace: string,
  message: string,
): Promise<void> {
  await runGitWrite(["commit", "-m", message], workspace);
}

export async function pushMainToOrigin(workspace: string): Promise<void> {
  await runGitWrite(["push", "origin", "main"], workspace);
}

export async function pushBranchToOrigin(
  workspace: string,
  branchName: string,
): Promise<void> {
  await runGitWrite(["push", "-u", "origin", branchName], workspace);
}

export async function hasStagedChanges(workspace: string): Promise<boolean> {
  const output = await runGitWrite(["status", "--porcelain"], workspace);
  return output
    .split("\n")
    .some((line) => line.length > 0 && line[0] !== " " && line[0] !== "?");
}
