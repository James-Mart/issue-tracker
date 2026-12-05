import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GIT = [
  "-c",
  "user.name=test",
  "-c",
  "user.email=test@example.com",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "protocol.file.allow=always",
];

export function git(cwd: string, args: string[]): string {
  return execFileSync("git", [...GIT, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export interface GitWorkspaceWithOrigin {
  root: string;
  origin: string;
  workspace: string;
  cleanup(): void;
}

/** Create a local git repo on `main` pushed to a local bare `origin` remote. */
export function createGitWorkspaceWithOrigin(
  prefix: string,
): GitWorkspaceWithOrigin {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const origin = join(root, "origin.git");
  const workspace = join(root, "workspace");
  mkdirSync(origin, { recursive: true });
  mkdirSync(workspace, { recursive: true });

  git(origin, ["init", "--bare", "-b", "main"]);
  git(workspace, ["init", "-b", "main"]);
  writeFileSync(join(workspace, "README.md"), "seed\n");
  git(workspace, ["add", "README.md"]);
  git(workspace, ["commit", "-m", "initial"]);
  git(workspace, ["remote", "add", "origin", origin]);
  git(workspace, ["push", "-u", "origin", "main"]);

  return {
    root,
    origin,
    workspace,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Create `branch` from `from` (default `main`) and add `count` commits to it. */
export function createBranchCommits(
  workspace: string,
  branch: string,
  opts: { from?: string; count: number; filePrefix?: string },
): void {
  git(workspace, ["checkout", "-b", branch, opts.from ?? "main"]);
  const prefix = opts.filePrefix ?? branch.replaceAll("/", "-");
  for (let i = 1; i <= opts.count; i += 1) {
    const fileName = `${prefix}-${i}.txt`;
    writeFileSync(join(workspace, fileName), `${branch} commit ${i}\n`);
    git(workspace, ["add", fileName]);
    git(workspace, ["commit", "-m", `${branch} commit ${i}`]);
  }
}

/** Push a commit directly to `origin` on `branch` from an independent clone. */
export function advanceRemoteBranch(
  fixture: GitWorkspaceWithOrigin,
  branch: string,
  fileName: string,
  content: string,
): void {
  const peer = mkdtempSync(join(fixture.root, "peer-"));
  git(fixture.root, ["clone", fixture.origin, peer]);
  const remoteHeads = git(peer, ["ls-remote", "--heads", "origin", branch]);
  if (remoteHeads) {
    git(peer, ["checkout", "-B", branch, `origin/${branch}`]);
  } else {
    git(peer, ["checkout", "-b", branch, "origin/main"]);
  }
  writeFileSync(join(peer, fileName), content);
  git(peer, ["add", fileName]);
  git(peer, ["commit", "-m", `remote ${branch} ${fileName}`]);
  git(peer, ["push", "-u", "origin", branch]);
}
