/**
 * Transport on the Vite dev path — the `:8060` shape a browser hits during
 * development, where the client arrives as hundreds of separate ES modules and
 * the SharedWorker script is resolved through `?sharedworker&url`. Every other
 * spec runs against the built bundle.
 */
import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { type Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const APP_DIR = fileURLToPath(new URL("..", import.meta.url));
const VITE_BIN = fileURLToPath(
  new URL("../node_modules/vite/bin/vite.js", import.meta.url),
);
const READY_TIMEOUT_MS = 90_000;

type DevServer = { baseURL: string; stop: () => Promise<void> };

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  return port;
}

/** The client half of `npm run dev`, with `/api` proxied to the seeded API. */
async function startViteDev(apiTarget: string): Promise<DevServer> {
  const port = await freePort();
  const child = spawn(process.execPath, [VITE_BIN], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      // The seeded fixture boots the API in production mode; the server that
      // serves the client here has to stay a dev server.
      NODE_ENV: "development",
      VITE_DEV_PORT: String(port),
      VITE_API_PROXY_TARGET: apiTarget,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log: string[] = [];
  child.stdout.on("data", (chunk: Buffer) => log.push(String(chunk)));
  child.stderr.on("data", (chunk: Buffer) => log.push(String(chunk)));

  const baseURL = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    if (child.exitCode !== null) {
      throw new Error(`vite dev server exited: ${log.join("")}`);
    }
    const reachable = await fetch(`${baseURL}/`).then(
      (res) => res.ok,
      // Still binding the port.
      () => false,
    );
    if (reachable) break;
    if (Date.now() > deadline) {
      throw new Error(`vite dev server never came up: ${log.join("")}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return {
    baseURL,
    stop: async () => {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });
    },
  };
}

async function setSeedStoryTitle(
  page: Page,
  baseURL: string,
  title: string,
): Promise<void> {
  const res = await page.request.patch(`${baseURL}/api/issues/seed-story`, {
    data: { title },
  });
  if (!res.ok()) {
    throw new Error(`patching seed-story failed: ${res.status()}`);
  }
}

/** Shell paints from the dev module graph, and a server event reaches the tab. */
async function expectShellAndLiveIssueUpdate(
  page: Page,
  baseURL: string,
): Promise<void> {
  await page.goto(`${baseURL}/projects/seed-proj/issues/seed-story`);
  const main = page.getByRole("main");
  await expect(main.getByText("Seed story").first()).toBeVisible();
  await expect(page.locator("[data-bootstrap-fault]")).toHaveCount(0);

  const renamed = `Seed story live ${Date.now()}`;
  try {
    await setSeedStoryTitle(page, baseURL, renamed);
    // Nothing reloads this tab, so the new title can only arrive over the
    // transport as an `issues` frame.
    await expect(main.getByText(renamed).first()).toBeVisible({
      timeout: 20_000,
    });
  } finally {
    // Later tests in this worker share the seeded tree.
    await setSeedStoryTitle(page, baseURL, "Seed story");
  }
}

test.describe("transport on the Vite dev path", () => {
  // A cold dev server transforms the whole client on the first request.
  test.describe.configure({ timeout: 180_000 });

  let dev: DevServer;

  test.beforeAll(async ({ seededApp }) => {
    dev = await startViteDev(seededApp.baseURL);
  });

  test.afterAll(async () => {
    await dev.stop();
  });

  test("SharedWorker branch resolves the dev worker script and stays live", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const workerScriptRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("transport.shared-worker")) {
        workerScriptRequests.push(request.url());
      }
    });
    try {
      await expectShellAndLiveIssueUpdate(page, dev.baseURL);
      expect(await page.evaluate(() => typeof SharedWorker)).toBe("function");
      expect(
        workerScriptRequests.some((url) => url.includes("sharedworker")),
      ).toBe(true);
    } finally {
      await context.close();
    }
  });
});
