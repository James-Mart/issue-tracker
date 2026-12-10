// Worker-thread entry started by the issue-tracker server. Loads the built CLI
// bundle and serves read-only `issue` invocations that CLI processes for this
// app checkout and store hand over, on a Unix socket, off the server's main
// thread. Exits with RELOAD when the bundle on disk is rebuilt, and with
// UNAVAILABLE when it cannot serve yet; the server starts it again.
import { rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
import { bundlePaths, isBundleFresh } from "./cli-bundle.mjs";
import { handoverSocketPath, manifestKey } from "./cli-handover.mjs";

const RELOAD = 0;
const UNAVAILABLE = 1;

const SOCKET_PROBE_TIMEOUT_MS = 500;

const { appDir } = workerData;
const paths = bundlePaths(appDir);
const socketPath = handoverSocketPath(appDir, process.env);

function socketAnswers(path) {
  return new Promise((done) => {
    const probe = request({ socketPath: path, path: "/", timeout: SOCKET_PROBE_TIMEOUT_MS }, (res) => {
      res.resume();
      done(true);
    });
    probe.on("timeout", () => probe.destroy());
    probe.on("error", () => done(false));
    probe.end();
  });
}

function currentManifestKey() {
  try {
    return manifestKey(paths.manifestPath);
  } catch {
    return undefined;
  }
}

function readJson(req) {
  return new Promise((done, fail) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        done(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        fail(err);
      }
    });
    req.on("error", fail);
  });
}

function reply(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

if (!socketPath || !isBundleFresh(paths)) process.exit(UNAVAILABLE);
const loadedKey = currentManifestKey();
if (loadedKey === undefined) process.exit(UNAVAILABLE);
const cli = createRequire(import.meta.url)(paths.bundlePath);
// Another server for this checkout and store already serves it.
if (await socketAnswers(socketPath)) process.exit(UNAVAILABLE);
rmSync(socketPath, { force: true });
cli.startHandoverService(parentPort);

let pending = Promise.resolve();
let reloading = false;

const server = createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/run") {
    reply(res, 404, { declined: "not a handover request" });
    return;
  }
  readJson(req).then(
    (request) => {
      if (request.manifestKey !== loadedKey) {
        reply(res, 409, { declined: "runs another build of the CLI" });
        if (!reloading && currentManifestKey() !== loadedKey) {
          reloading = true;
          server.close(() => process.exit(RELOAD));
          server.closeAllConnections();
        }
        return;
      }
      pending = pending
        .then(() => cli.runHandedOverInvocation(request))
        .then(
          (result) => reply(res, "declined" in result ? 409 : 200, result),
          (err) => reply(res, 500, { declined: err instanceof Error ? err.message : String(err) }),
        );
    },
    () => reply(res, 400, { declined: "unreadable request" }),
  );
});
// Another server for this checkout and store bound the socket first.
server.on("error", () => process.exit(UNAVAILABLE));
server.listen(socketPath);
