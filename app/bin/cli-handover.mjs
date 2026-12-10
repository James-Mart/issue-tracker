import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

// Read-only commands that launch nothing but read-only git on most of the
// paths agents use them for. The serving thread still declines any run that
// writes the store or launches anything else (`story get` of a field that
// fetches the merge base does), and this process runs it.
const HANDOVER_COMMANDS = [
  ["get"],
  ["list"],
  ["summary"],
  ["trace"],
  ["tree"],
  ["view"],
  ["effort", "get"],
  ["effort", "outline", "view"],
  ["effort", "view"],
  ["project", "get"],
  ["project", "view"],
  ["review", "get"],
  ["review", "view"],
  ["root", "get"],
  ["root", "view"],
  ["story", "get"],
  ["story", "view"],
  ["task", "get"],
  ["task", "model"],
  ["task", "view"],
];

// Covers the slowest local runs, which load the whole store, with room for a
// serving thread that is still rescanning after a burst of writes.
const HANDOVER_TIMEOUT_MS = 3_000;

/** Whether `argv` names a command the serving thread may run. */
export function isHandoverCommand(argv) {
  return HANDOVER_COMMANDS.some(
    (words) =>
      argv.length >= words.length && words.every((word, i) => argv[i] === word),
  );
}

/**
 * The socket a server for this app checkout and store serves handed-over
 * invocations on. Undefined for a relative `ISSUES_DIR`, which only the
 * invoking process can resolve.
 */
export function handoverSocketPath(appDir, env) {
  const issuesDir = env.ISSUES_DIR ?? join(appDir, "..", "issues");
  if (!isAbsolute(issuesDir)) return undefined;
  const key = createHash("sha1")
    .update(`${resolve(appDir)}\0${resolve(issuesDir)}`)
    .digest("hex")
    .slice(0, 16);
  return join(tmpdir(), `issue-cli-${key}.sock`);
}

/** Identifies one build of the CLI bundle. */
export function manifestKey(manifestPath) {
  return createHash("sha1").update(readFileSync(manifestPath)).digest("hex");
}

/**
 * Hand `argv` to the running server's CLI thread. Resolves to its output, or
 * to null when no thread serves this checkout and store, it runs another
 * build of the bundle, it declines the command, or it does not answer in time.
 */
export function handOver({ appDir, argv, manifestPath, startupMs }) {
  const socketPath = handoverSocketPath(appDir, process.env);
  if (!socketPath || !isHandoverCommand(argv)) return Promise.resolve(null);
  let key;
  try {
    key = manifestKey(manifestPath);
  } catch {
    return Promise.resolve(null);
  }
  const body = JSON.stringify({
    manifestKey: key,
    argv,
    env: process.env,
    startedAtMs: performance.timeOrigin,
    startupMs,
  });
  return new Promise((done) => {
    const req = request(
      { socketPath, path: "/run", method: "POST", timeout: HANDOVER_TIMEOUT_MS },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          if (res.statusCode !== 200) return done(null);
          try {
            const reply = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            done(typeof reply.status === "number" ? reply : null);
          } catch {
            done(null);
          }
        });
        res.on("error", () => done(null));
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => done(null));
    req.end(body);
  });
}
