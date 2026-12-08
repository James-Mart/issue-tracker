import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  agentSdk,
  type AgentStreamEvent,
} from "./agent-sdk.js";
import { COMPOSER_25_SELECTION } from "./model-pins.test-helpers.js";
import { agentCapabilities, resolveRoleRuntime } from "./role-runtime.js";

// Live SDK suite: authored and preserved, but excluded from the default
// `npm test` (which must never contact the SDK/network or spend tokens).
// Enabled only via `npm run test:live`, which sets `CURSOR_SDK_LIVE` and
// requires a real `CURSOR_API_KEY`.

/** A real turn outlives vitest's default per-test timeout many times over. */
const LIVE_TIMEOUT_MS = 300_000;

const STORE_DIR = join(process.cwd(), ".agent-state-test");

describe.skipIf(!process.env.CURSOR_SDK_LIVE)("agent-sdk (live)", () => {
  it(
    "runs a prompt to completion through the merged stream",
    async () => {
      await using agent = await agentSdk.createAgent({
        cwd: process.cwd(),
        model: COMPOSER_25_SELECTION,
        storeDir: STORE_DIR,
        capabilities: agentCapabilities(
          resolveRoleRuntime(undefined, { fresh: true }),
          {},
        ),
      });

      const run = await agent.send('Reply with the single word "pong".');
      const events: AgentStreamEvent[] = [];
      for await (const event of run) {
        events.push(event);
      }
      const result = await run.wait();

      expect(events.some((e) => e.kind === "message")).toBe(true);
      expect(result.status).toBe("finished");
    },
    LIVE_TIMEOUT_MS,
  );
});
