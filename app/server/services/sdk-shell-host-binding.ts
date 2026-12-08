import { createRequire } from "node:module";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * `overrideShellExecutor` replaces the SDK's `LocalShellExecutor`. The SDK
 * does not pass that executor in, so a command allowed to run would lose its
 * sandbox policy, permission checks, streaming, and exit reporting.
 *
 * Each build assigns the slot with one of these shapes:
 *
 * `p=e.overrideShellExecutor??(!0===e.suppressDefaultShellExecutor?void 0:new WD(...))`
 * `f=e.overrideShellExecutor??(e.suppressDefaultShellExecutor===!0?void 0:new Tft(...))`
 *
 * The rewrite constructs that same executor and passes it as the last
 * argument of our `execute`.
 *
 * The Shell tool mostly runs through the shell-stream and background-shell
 * executors, which `overrideShellExecutor` does not replace. Their
 * registrations are rewritten to hand the SDK executor to the override's
 * `executeStream` / `executeBackground` the same way, when the override has
 * them.
 *
 * `sdk-shell-host-binding-boot` and `scripts/ensure-sdk-shell-host.ts` run
 * the rewrite before `@cursor/sdk` is evaluated, because a module already
 * loaded from the unpatched file keeps the old functions.
 */
const SHELL_SLOT =
  /([A-Za-z_$][\w$]*)=e\.overrideShellExecutor\?\?\((!0===e\.suppressDefaultShellExecutor|e\.suppressDefaultShellExecutor===!0)\?void 0:new ([A-Za-z_$][\w$]*)\(this\.permissionsService,([A-Za-z_$][\w$]*),this\.ignoreService,this\.pendingDecisionStore\)\)/;

const STREAM_SLOT =
  "(this.shellStreamExecutor,void 0,this.shellRedeliveryCaches.shellStream)";

const BACKGROUND_SLOT =
  /(\{execute:async\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)=>\{try\{return await this\.backgroundShellExecutor\.execute\(\2,\3,\4\)\}finally\{[A-Za-z_$][\w$]*\(\)\}\}\})(,void 0,this\.shellRedeliveryCaches\.backgroundShell\))/;

const MARKER = "function hostShellBound(user,hostShell)";

const ROUTE =
  'function hostShellRoute(user,method,sdk){return user&&typeof user[method]==="function"?{execute:function(...n){return user[method](...n,sdk)}}:sdk}';

const STREAM_MARKER = 'e.overrideShellExecutor,"executeStream",';
const BACKGROUND_MARKER = 'e.overrideShellExecutor,"executeBackground",';

const UNRECOGNIZED =
  "@cursor/sdk shell executor slot no longer matches the host-shell binding";

function routed(method: string, executor: string): string {
  return `(${ROUTE})(e.overrideShellExecutor,"${method}",${executor})`;
}

function bindSlot(
  source: string,
  marker: string,
  rewrite: (source: string) => string,
): string {
  if (source.includes(marker)) return source;
  const next = rewrite(source);
  if (next === source) throw new Error(UNRECOGNIZED);
  return next;
}

export function rewriteSdkShellBinding(source: string): string | undefined {
  if (!source.includes("e.overrideShellExecutor")) return undefined;
  let next = bindSlot(source, MARKER, (s) =>
    s.replace(SHELL_SLOT, (_full, dest, suppress, ctor, core) => {
      const constructed = `new ${ctor}(this.permissionsService,${core},this.ignoreService,this.pendingDecisionStore)`;
      return `${dest}=e.overrideShellExecutor?(${MARKER}{return{execute:function(...n){return user.execute(...n,hostShell)}}})(e.overrideShellExecutor,${constructed}):(${suppress}?void 0:${constructed})`;
    }),
  );
  next = bindSlot(next, STREAM_MARKER, (s) =>
    s.replace(
      STREAM_SLOT,
      () =>
        `(${routed("executeStream", "this.shellStreamExecutor")},void 0,this.shellRedeliveryCaches.shellStream)`,
    ),
  );
  next = bindSlot(next, BACKGROUND_MARKER, (s) =>
    s.replace(
      BACKGROUND_SLOT,
      (_full, executor: string, _a, _b, _c, rest: string) =>
        `${routed("executeBackground", executor)}${rest}`,
    ),
  );
  return next === source ? undefined : next;
}

function javascriptFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...javascriptFiles(path));
    else if (entry.isFile() && entry.name.endsWith(".js")) found.push(path);
  }
  return found;
}

function sdkPackageRoot(entry: string): string {
  let dir = dirname(entry);
  for (;;) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        name?: string;
      };
      if (parsed.name === "@cursor/sdk") return dir;
    } catch {
      // Not this directory.
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(UNRECOGNIZED);
}

/** Patch every installed `@cursor/sdk` build. Idempotent. */
export function ensureSdkShellHostBinding(): { patched: number; already: number } {
  const require = createRequire(import.meta.url);
  const dist = join(sdkPackageRoot(require.resolve("@cursor/sdk")), "dist");
  let patched = 0;
  let already = 0;
  for (const path of javascriptFiles(dist)) {
    const source = readFileSync(path, "utf8");
    if (!source.includes("e.overrideShellExecutor")) continue;
    const next = rewriteSdkShellBinding(source);
    if (next === undefined) {
      already += 1;
      continue;
    }
    writeFileSync(path, next);
    patched += 1;
  }
  if (patched + already === 0) {
    throw new Error(UNRECOGNIZED);
  }
  return { patched, already };
}
