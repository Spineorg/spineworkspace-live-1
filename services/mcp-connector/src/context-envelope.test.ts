import { describe, it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  requireContextEnvelope,
  ContextEnvelopeError,
  type ContextEnvelopeInput,
} from "./context-envelope";
import { createSpineMcpServer } from "./spine-mcp-server";

// ─── The single gate, in isolation ──────────────────────────────────────────

const completeInput: ContextEnvelopeInput = {
  tenantId: "tenant-1",
  principalId: "user-1",
  purpose: "read the active account risk",
  permissionScope: "member",
  correlationId: "corr-1",
};

describe("requireContextEnvelope (fail-closed gate)", () => {
  it("returns a frozen envelope when every component is present", () => {
    const envelope = requireContextEnvelope(completeInput);
    expect(envelope).toEqual({
      tenantId: "tenant-1",
      principalId: "user-1",
      purpose: "read the active account risk",
      permissionScope: "member",
      correlationId: "corr-1",
    });
    expect(Object.isFrozen(envelope)).toBe(true);
  });

  it("trims surrounding whitespace on accepted fields", () => {
    const envelope = requireContextEnvelope({
      tenantId: "  tenant-1 ",
      principalId: " user-1 ",
      purpose: " purpose ",
      permissionScope: " member ",
      correlationId: " corr-1 ",
    });
    expect(envelope.tenantId).toBe("tenant-1");
    expect(envelope.correlationId).toBe("corr-1");
  });

  it.each([
    ["tenant", "tenantId", "tenant_missing"],
    ["principal", "principalId", "principal_missing"],
    ["purpose", "purpose", "purpose_missing"],
    ["permission scope", "permissionScope", "permission_scope_missing"],
    ["correlation id", "correlationId", "correlation_id_missing"],
  ] as const)("fails closed when %s is missing", (_label, field, code) => {
    const input = { ...completeInput, [field]: undefined };
    expect(() => requireContextEnvelope(input)).toThrowError(ContextEnvelopeError);
    try {
      requireContextEnvelope(input);
    } catch (error) {
      expect(error).toBeInstanceOf(ContextEnvelopeError);
      expect((error as ContextEnvelopeError).code).toBe(code);
    }
  });

  it.each([
    ["tenantId"],
    ["principalId"],
    ["purpose"],
    ["permissionScope"],
    ["correlationId"],
  ] as const)("fails closed when %s is blank/whitespace", (field) => {
    const input = { ...completeInput, [field]: "   " };
    expect(() => requireContextEnvelope(input)).toThrowError(ContextEnvelopeError);
  });
});

// ─── Wired into the MCP tool surface (proves rejection precedes dispatch) ────

interface Spy {
  db: any;
  prepare: ReturnType<typeof vi.fn>;
}

function makeEnvWithDbSpy(): { env: any; spy: Spy } {
  // resolveSchema (the FIRST thing dispatchSpineTool does) calls
  // CACHE_DB.prepare(...).bind(...).first(). If the gate rejects before
  // dispatch, prepare must never be called.
  const prepare = vi.fn(() => ({
    bind: vi.fn(() => ({
      first: vi.fn(async () => null),
      run: vi.fn(async () => ({ success: true })),
    })),
  }));
  const db = { prepare };
  const env = {
    CACHE_DB: db,
    SPINE_ENCRYPTION_KEY: "test-key",
    VECTORIZE: { query: vi.fn() },
    CACHE: {},
    MCP_SERVICE_SECRET: "secret",
  };
  return { env, spy: { db, prepare } };
}

function makeActor(overrides: Record<string, unknown> = {}) {
  return {
    tenant_id: "tenant-1",
    user_id: "user-1",
    email: "user@example.com",
    role: "enterprise-admin",
    tier: "enterprise",
    connected_sources: [],
    _authenticated: true,
    ...overrides,
  } as any;
}

async function callTool(server: ReturnType<typeof createSpineMcpServer>, args: any) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  try {
    return (await client.callTool({ name: "spine.summary", arguments: args })) as any;
  } finally {
    await client.close();
  }
}

describe("Spine MCP tool surface — fail-closed envelope enforcement", () => {
  it("dispatches when a complete envelope is present", async () => {
    const { env, spy } = makeEnvWithDbSpy();
    const server = createSpineMcpServer(makeActor(), env);

    const result = await callTool(server, {
      tenant_id: "tenant-1",
      purpose: "summarize the workspace spine",
      correlation_id: "corr-123",
    });

    expect(result.isError).toBeFalsy();
    // dispatchSpineTool reached resolveSchema → DB was queried.
    expect(spy.prepare).toHaveBeenCalled();
  });

  it.each([
    ["purpose", { tenant_id: "tenant-1", correlation_id: "corr-123" }],
    ["correlation id", { tenant_id: "tenant-1", purpose: "summarize" }],
  ])("rejects a call missing %s BEFORE any dispatch", async (_label, args) => {
    const { env, spy } = makeEnvWithDbSpy();
    const server = createSpineMcpServer(makeActor(), env);

    const result = await callTool(server, args);

    expect(result.isError).toBe(true);
    // No dispatch side effect: dispatchSpineTool never ran resolveSchema.
    expect(spy.prepare).not.toHaveBeenCalled();
  });

  it("rejects a call from an actor without a permission scope BEFORE any dispatch", async () => {
    const { env, spy } = makeEnvWithDbSpy();
    // Blank role => no permission scope in the envelope.
    const server = createSpineMcpServer(makeActor({ role: "" }), env);

    const result = await callTool(server, {
      tenant_id: "tenant-1",
      purpose: "summarize",
      correlation_id: "corr-123",
    });

    expect(result.isError).toBe(true);
    expect(spy.prepare).not.toHaveBeenCalled();
  });

  it("rejects a call from an actor without a principal id BEFORE any dispatch", async () => {
    const { env, spy } = makeEnvWithDbSpy();
    const server = createSpineMcpServer(makeActor({ user_id: "" }), env);

    const result = await callTool(server, {
      tenant_id: "tenant-1",
      purpose: "summarize",
      correlation_id: "corr-123",
    });

    expect(result.isError).toBe(true);
    expect(spy.prepare).not.toHaveBeenCalled();
  });
});
