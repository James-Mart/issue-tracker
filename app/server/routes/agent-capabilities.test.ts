import { createServer, type Server } from "http";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import type { CapabilityCatalog } from "../services/capability-catalog.js";
import { createAgentCapabilitiesRouter } from "./agent-capabilities.js";

const catalog: CapabilityCatalog = {
  profiles: [
    {
      id: "read-only",
      title: "Read-only",
      description: "Reads files, git, and the tracker without writing.",
      abilities: [],
      set: {
        settingSources: [],
        inject: [],
        customTools: ["issue_read"],
        builtins: ["read"],
        mcp: [],
      },
      roleIds: ["issue-tracker-research"],
    },
  ],
  roles: [
    {
      id: "issue-tracker-research",
      title: "research",
      description: "Answers one question.",
      profileId: "read-only",
      launch: ["delegable"],
      extension: {
        settingSources: [],
        inject: [],
        customTools: [],
        builtins: [],
        mcp: [],
        supportingDocs: [],
      },
      effective: [
        {
          kind: "roleBody",
          value: "agents/issue-tracker-research.md",
          source: "role",
        },
        { kind: "customTool", value: "issue_read", source: "profile" },
        { kind: "builtin", value: "read", source: "profile" },
      ],
      abilities: [],
      addedAbilities: [],
      additionCount: 0,
    },
  ],
};

describe("GET /api/agent-capabilities", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (!server) return;
    const closing = server;
    server = undefined;
    await new Promise<void>((resolve, reject) => {
      closing.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("returns the capability catalog", async () => {
    const app = express();
    app.use(
      "/api/agent-capabilities",
      createAgentCapabilitiesRouter(() => catalog),
    );
    server = createServer(app);
    await new Promise<void>((resolve) => {
      server!.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("expected a TCP port");
    }
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/agent-capabilities`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(catalog);
  });
});
