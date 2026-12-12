import { describe, it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer, MCP_TOOL_DEFINITIONS, type McpActor } from "./mcp-server";

// The standard MCP surface. These tests prove (1) the fail-closed context
// envelope is wired ahead of dispatch here too — a rejection carries the typed
// `code` and never reaches the tool handler — and (2) the required envelope
// args are declared in the advertised tool schemas so the contract is
// discoverable.

function makeLog() {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } as any;
}

function makeActor(overrides: Partial<McpActor> = {}): McpActor {
  return {
    tenant_id: "tenant-1",
    user_id: "user-1",
    roles: ["Admin"],
    scope: "mcp:tools tenant:read",
    ...overrides,
  };
}

async function callTool(server: ReturnType<typeof createMcpServer>, name: string, args: any) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  try {
    return (await client.callTool({ name, arguments: args })) as any;
  } finally {
    await client.close();
  }
}

describe("Standard MCP tool surface — fail-closed envelope enforcement", () => {
  it("declares purpose and correlation_id as required on every advertised tool", () => {
    for (const tool of MCP_TOOL_DEFINITIONS) {
      const schema = tool.inputSchema as {
        required?: string[];
        properties?: Record<string, unknown>;
      };
      expect(schema.properties?.purpose).toBeDefined();
      expect(schema.properties?.correlation_id).toBeDefined();
      expect(schema.required).toContain("purpose");
      expect(schema.required).toContain("correlation_id");
    }
  });

  it("rejects a call missing the envelope with a typed code BEFORE any dispatch", async () => {
    // A D1 whose prepare() throws if ever called — the gate must reject first.
    const env = {
      DB: {
        prepare: vi.fn(() => {
          throw new Error("dispatch reached the DB — gate did not fail closed");
        }),
      },
    } as any;
    const server = createMcpServer(makeActor(), env, makeLog());

    // proposal.list needs tenant:read (mcp:tools is transport-only); omit purpose.
    const result = await callTool(server, "proposal.list", {
      tenant_id: "tenant-1",
      correlation_id: "corr-1",
    });

    expect(result.isError).toBe(true);
    const payload = JSON.parse(result.content[0].text);
    expect(payload.code).toBe("purpose_missing");
    expect(env.DB.prepare).not.toHaveBeenCalled();
  });

  it("rejects a call missing correlation_id with the matching typed code", async () => {
    const env = { DB: { prepare: vi.fn() } } as any;
    const server = createMcpServer(makeActor(), env, makeLog());

    const result = await callTool(server, "proposal.list", {
      tenant_id: "tenant-1",
      purpose: "review the queue",
    });

    expect(result.isError).toBe(true);
    const payload = JSON.parse(result.content[0].text);
    expect(payload.code).toBe("correlation_id_missing");
  });
});
