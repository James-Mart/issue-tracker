import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where ssh keeps connections open for later git commands to reuse. */
export const SSH_CONTROL_DIR = join(homedir(), ".ssh", "cm");

const SSH_CONFIG = join(homedir(), ".ssh", "config");

const GITHUB_CONNECTION_REUSE = `Host github.com
  ControlMaster auto
  ControlPath ~/.ssh/cm/%n-%C
  ControlPersist 5m
  ServerAliveInterval 30
`;

function namesGithub(config: string): boolean {
  return config.split("\n").some((line) => {
    const [keyword, ...patterns] = line.trim().split(/\s+/);
    return keyword?.toLowerCase() === "host" && patterns.includes("github.com");
  });
}

function readConfig(): string {
  try {
    return readFileSync(SSH_CONFIG, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  }
}

/**
 * Have every ssh to github.com on this machine, agents' git included, reuse
 * one connection for a few minutes. A `~/.ssh/config` that already has a
 * github.com block is left as it is.
 */
export function ensureGithubSshConnectionReuse(): void {
  try {
    mkdirSync(SSH_CONTROL_DIR, { recursive: true, mode: 0o700 });
    const config = readConfig();
    if (namesGithub(config)) return;
    const separator = config.length > 0 && !config.endsWith("\n") ? "\n" : "";
    appendFileSync(SSH_CONFIG, separator + GITHUB_CONNECTION_REUSE, { mode: 0o600 });
  } catch (err) {
    console.error("could not set up SSH connection reuse for github.com:", err);
  }
}
