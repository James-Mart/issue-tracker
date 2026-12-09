import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { vi } from "vitest";
import { refreshStorePathsFromEnv } from "../config.js";
import type { AgentStreamEvent } from "./agent-sdk.js";
import { createFakeAgentSdk } from "./agent-sdk.fake.js";
import { resetDelegationConcurrencyForTests } from "./delegate-tool.js";
import { seedBuiltInPinCatalog } from "./model-pins.test-helpers.js";

export let agentsDir: string;
export let storeDir: string;
export let cwd: string;
let delegateTestStoreRoot: string;

function writeAgent(name: string, content: string): void {
  writeFileSync(join(agentsDir, name), content, "utf8");
}

export const ASSISTANT_STREAM: AgentStreamEvent[] = [
  {
    kind: "message",
    message: {
      type: "assistant",
      agent_id: "agent-nested",
      run_id: "run-nested",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "On it." }],
      },
    },
  },
];

export const NESTED_RUN_IDS = {
  agent_id: "agent-nested",
  run_id: "run-nested",
} as const;

export const CONTROL_ONLY_STREAM: AgentStreamEvent[] = [
  {
    kind: "message",
    message: {
      type: "request",
      ...NESTED_RUN_IDS,
      request_id: "req-1",
    },
  },
  {
    kind: "message",
    message: {
      type: "status",
      ...NESTED_RUN_IDS,
      status: "RUNNING",
    },
  },
  {
    kind: "message",
    message: {
      type: "usage",
      ...NESTED_RUN_IDS,
      usage: {
        inputTokens: 1,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 1,
      },
    },
  },
];

export function holdAfterStream(): { hold: Promise<void>; release: () => void } {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { hold, release };
}

export const FIXTURE_RULE = "Follow the fixture rule.";

const FIXTURE_CAPABILITY_GRANT = {
  settingSources: [],
  inject: [{ kind: "rule", path: "_fixture-rule.md" }],
  customTools: [
    "delegate",
    "delegations",
    "file_cursor_sdk_bug",
    "agent_stack_start",
    "agent_stack_stop",
    "agent_stack_redeploy",
  ],
  builtins: ["shell", "read", "edit", "mcp"],
  mcp: ["playwright"],
};

const FIXTURE_PROFILE = "chat";

const fixtureRoleIds = new Set<string>();

function writeFixtureManifest(): void {
  writeAgent(
    "capabilities.json",
    JSON.stringify({
      noRole: { profile: FIXTURE_PROFILE },
      profiles: {
        [FIXTURE_PROFILE]: {
          description: "Fixture chat profile.",
          ...FIXTURE_CAPABILITY_GRANT,
        },
      },
      roles: Object.fromEntries(
        [...fixtureRoleIds].map((roleId) => [
          roleId,
          { profile: FIXTURE_PROFILE },
        ]),
      ),
    }),
  );
}

/** Write a role definition and its manifest entry on the fixture profile. */
export function writeRole(roleId: string, content: string): void {
  writeAgent(`${roleId}.md`, content);
  fixtureRoleIds.add(roleId);
  writeFixtureManifest();
}

function createPinSeededIssuesRoot(prefix: string): {
  root: string;
  issuesRoot: string;
} {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const issuesRoot = join(root, "issues");
  mkdirSync(issuesRoot, { recursive: true });
  seedBuiltInPinCatalog(issuesRoot);
  return { root, issuesRoot };
}

export function setupDelegateToolTest(): void {
  const store = createPinSeededIssuesRoot("issue-delegate-pin-store-");
  delegateTestStoreRoot = store.root;
  vi.stubEnv("ISSUES_DIR", store.issuesRoot);
  refreshStorePathsFromEnv();

  agentsDir = mkdtempSync(join(tmpdir(), "issue-delegate-agents-"));
  storeDir = mkdtempSync(join(tmpdir(), "issue-delegate-store-"));
  cwd = mkdtempSync(join(tmpdir(), "issue-delegate-cwd-"));
  mkdirSync(agentsDir, { recursive: true });

  writeAgent("_fixture-rule.md", FIXTURE_RULE);
  fixtureRoleIds.clear();
  writeRole(
    "pinned-role",
    `---
name: pinned-role
model: cursor-grok-4.7
description: A pinned role for delegate tests.
---

You are the pinned role.

Follow the checklist.`,
  );
}

export function teardownDelegateToolTest(): void {
  resetDelegationConcurrencyForTests();
  vi.unstubAllEnvs();
  refreshStorePathsFromEnv();
  rmSync(delegateTestStoreRoot, { recursive: true, force: true });
  rmSync(agentsDir, { recursive: true, force: true });
  rmSync(storeDir, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
}

export async function waitForHandleSend(
  fake: ReturnType<typeof createFakeAgentSdk>,
  handleIndex: number,
): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (fake.handles[handleIndex]?.sends.length === 1) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for handle[${handleIndex}] send`);
}

export const NESTED_RUN_PUBLISH_AT = "2026-07-25T12:00:00.000Z";

export let nestedRunPublishRoot: string;
export let nestedRunIssuesRoot: string;
export let nestedRunWorkspaceDir: string;

export function setupNestedRunPublishTest(): void {
  // Nest issues/ under a unique root so conversations/ is not shared at
  // tmpdir()/conversations with other parallel Vitest workers.
  const store = createPinSeededIssuesRoot("issue-delegate-publish-");
  nestedRunPublishRoot = store.root;
  nestedRunIssuesRoot = store.issuesRoot;
  nestedRunWorkspaceDir = mkdtempSync(join(tmpdir(), "issue-delegate-ws-"));
  mkdirSync(join(nestedRunWorkspaceDir, ".git"));
  vi.resetModules();
  vi.stubEnv("ISSUES_DIR", nestedRunIssuesRoot);
  mkdirSync(join(nestedRunIssuesRoot, "platform"), { recursive: true });
  writeFileSync(
    join(nestedRunIssuesRoot, "platform", "issue.json"),
    JSON.stringify({
      id: "platform",
      kind: "project",
      title: "Platform",
      workspace: nestedRunWorkspaceDir,
      createdAt: NESTED_RUN_PUBLISH_AT,
      updatedAt: NESTED_RUN_PUBLISH_AT,
    }),
  );
}

/** Write a raw `issue.json` into the nested-run issues root. */
export function writeNestedRunIssue(
  id: string,
  body: Record<string, unknown>,
): void {
  mkdirSync(join(nestedRunIssuesRoot, id), { recursive: true });
  writeFileSync(
    join(nestedRunIssuesRoot, id, "issue.json"),
    JSON.stringify({
      id,
      createdAt: NESTED_RUN_PUBLISH_AT,
      updatedAt: NESTED_RUN_PUBLISH_AT,
      ...body,
    }),
  );
}

export function teardownNestedRunPublishTest(): void {
  resetDelegationConcurrencyForTests();
  vi.unstubAllEnvs();
  rmSync(nestedRunPublishRoot, { recursive: true, force: true });
  rmSync(nestedRunWorkspaceDir, { recursive: true, force: true });
}

export async function loadNestedRunPublishModules() {
  const { createConversation, readConversation, readDelegations, updateMeta } =
    await import("./conversations.js");
  const { conversationsDir } = await import("../config.js");
  const { subscribeFrames } = await import("./conversation-stream.js");
  const { createDelegateCustomTools: createTools } = await import(
    "./delegate-tool.js"
  );
  return {
    createConversation,
    readConversation,
    readDelegations,
    updateMeta,
    conversationsDir,
    subscribeFrames,
    createDelegateCustomTools: createTools,
  };
}
