import { describe, it, expect, vi, afterEach } from "vitest";
import app from "./index";

// Mock Firestore utility
vi.mock("./lib/firestore", () => ({
  updateFirestoreDocument: vi.fn().mockResolvedValue({}),
}));

describe("MCP Connector - Session Memory Capture", () => {
  const MCP_KEY = "test-token";
  const env = {
    MCP_CONNECTOR_API_KEY: MCP_KEY,
    FIRESTORE_PROJECT_ID: "test-project",
    ENVIRONMENT: "test",
    DB: {
      prepare: (query: string) => ({ bind: () => ({
        all: async () => ({ results: query.includes("tenant_users")
          ? [{ user_id: "user-server", tenant_id: "tenant-server", role: "member" }]
          : [{ id: "workspace-server" }] }),
      }) }),
    },
  };
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
  });

  it("should return 401 if API key is missing", async () => {
    const res = await app.request(
      "/v1/mcp/save_session_memory",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
      env
    );

    expect(res.status).toBe(401);
  });

  it("should return 401 if API key is invalid", async () => {
    const res = await app.request(
      "/v1/mcp/save_session_memory",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer invalid-key",
        },
        body: JSON.stringify({}),
      },
      env
    );

    expect(res.status).toBe(401);
  });

  it("should return 400 if payload is invalid", async () => {
    const res = await app.request(
      "/v1/mcp/save_session_memory",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${MCP_KEY}`,
        },
        body: JSON.stringify({
          tenant_id: "tenant-1",
          // missing session_id, tool_source, etc.
        }),
      },
      env
    );

    expect(res.status).toBe(400);
    const body: any = await res.json();
    expect(body.error).toBe("validation_failed");
  });

  it("should return 200 and store memories if payload is valid", async () => {
    const payload = {
      tenant_id: "tenant-123",
      session_id: "session-456",
      tool_source: "claude",
      summary: "Discussed project architecture.",
      memories: [
        {
          memory_type: "decision",
          text: "Use Cloudflare Workers for all edge services.",
        },
      ],
    };

    const res = await app.request(
      "/v1/mcp/save_session_memory",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${MCP_KEY}`,
        },
        body: JSON.stringify(payload),
      },
      env
    );

    expect(res.status).toBe(200);
    const result: any = await res.json();
    expect(result.status).toBe("success");
    expect(result.stored_memories).toBe(1);
    expect(result.tenant_id).toBe("tenant-123");
    expect(result.session_id).toBe("session-456");
  });

  it("should enforce memory limit (max 50)", async () => {
    const manyMemories = Array.from({ length: 51 }, (_, i) => ({
      memory_type: "note",
      text: `Note ${i}`,
    }));

    const res = await app.request(
      "/v1/mcp/save_session_memory",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${MCP_KEY}`,
        },
        body: JSON.stringify({
          tenant_id: "t1",
          session_id: "s1",
          tool_source: "test",
          summary: "too many",
          memories: manyMemories,
        }),
      },
      env
    );

    expect(res.status).toBe(400);
    const body: any = await res.json();
    expect(body.error).toBe("validation_failed");
  });

  it("resolves active context identity from the trusted gateway, not the browser event", async () => {
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          run: vi.fn(async () => ({ success: true })),
          all: vi.fn(async () => ({ results: [{ user_id: "user-server", tenant_id: "tenant-server", role: "member" }] })),
        })),
      })),
    };

    const res = await app.request(
      "/v1/continuity-bridge/active-context",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-worker": "spineworkspace-gateway",
          "x-iw-gateway-auth": "test-gateway-secret",
          "x-tenant-id": "tenant-server",
          "x-user-id": "user-server",
          "x-user-role": "Member",
          "x-oauth-scope": "continuity:read",
        },
        body: JSON.stringify({
          event: {
            eventId: "ctx-1",
            tenantId: "tenant-attacker",
            userId: "user-attacker",
            route: "/work/accounts",
            viewId: "accounts",
            entityType: "account",
            entityId: "acc-1",
            eventType: "entity.focused",
            occurredAt: "2026-07-13T12:00:00.000Z",
          },
        }),
      },
      {
        ...env,
        GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
        DB: db,
      } as any
    );

    expect(res.status).toBe(202);
    const body: any = await res.json();
    expect(body.activeContext.tenantId).toBe("tenant-server");
    expect(body.activeContext.userId).toBe("user-server");
    expect(body.activeContext.tenantId).not.toBe("tenant-attacker");
  });

  it("does not treat a forged cf-worker header as Gateway authentication", async () => {
    const res = await app.request(
      "/v1/continuity-bridge/active-context",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-worker": "spineworkspace-gateway",
          "x-tenant-id": "tenant-attacker",
          "x-user-id": "user-attacker",
        },
        body: JSON.stringify({
          event: {
            eventId: "ctx-forged",
            route: "/work/accounts",
            viewId: "accounts",
            eventType: "view.opened",
            occurredAt: "2026-07-13T12:00:00.000Z",
          },
        }),
      },
      {
        ...env,
        GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
        DB: {},
      } as any
    );

    expect(res.status).toBe(401);
  });

  it("accepts only the four canonical Workbench controls from the trusted Gateway", async () => {
    const res = await app.request(
      "/v1/continuity-bridge/actions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-worker": "spineworkspace-gateway",
          "x-iw-gateway-auth": "test-gateway-secret",
          "x-tenant-id": "tenant-server",
          "x-user-id": "user-server",
          "x-user-role": "member",
        },
        body: JSON.stringify({
          action: "invoke_raw_connector",
          provider: "salesforce",
        }),
      },
      {
        ...env,
        GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
      } as any
    );

    expect(res.status).toBe(400);
    const body: any = await res.json();
    expect(body.error).toBe("invalid_canonical_control");
  });

  it("requires a concrete plan reference before a Workbench approval can be requested", async () => {
    const res = await app.request(
      "/v1/continuity-bridge/actions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-worker": "spineworkspace-gateway",
          "x-iw-gateway-auth": "test-gateway-secret",
          "x-tenant-id": "tenant-server",
          "x-user-id": "user-server",
          "x-user-role": "manager",
        },
        body: JSON.stringify({ action: "APPROVE_TWINS_ACTION" }),
      },
      {
        ...env,
        GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
      } as any
    );

    expect(res.status).toBe(400);
    const body: any = await res.json();
    expect(body.error).toBe("invalid_canonical_control");
  });

  it("dispatches a public semantic tool with governed business context", async () => {
    const continuityFetch = vi.fn(async () =>
      Response.json({
        role: "ACCOUNT_SUCCESS",
        twinContext: { department: "CUSTOMER_SUCCESS", industry: "saas" },
        scopes: { org: [], team: [], role: [], personal: [] },
      })
    );
    const res = await app.request(
      "/v1/continuity-bridge/tools/get_my_continuity",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-worker": "spineworkspace-gateway",
          "x-iw-gateway-auth": "test-gateway-secret",
          "x-tenant-id": "tenant-server",
          "x-user-id": "user-server",
          "x-user-role": "member",
          "x-oauth-scope": "continuity:read",
        },
        body: JSON.stringify({ arguments: {} }),
      },
      {
        ...env,
        GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
        CONTINUITY: { fetch: continuityFetch }, CONTINUITY_MEMORY: { fetch: continuityFetch },
      } as any
    );

    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.business_context).toMatchObject({
      role: "ACCOUNT_SUCCESS",
      department: "CUSTOMER_SUCCESS",
      industry: "saas",
    });
  });

  it("does not expose provider-specific operations as public semantic tools", async () => {
    const res = await app.request(
      "/v1/continuity-bridge/tools/crm.read",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-worker": "spineworkspace-gateway",
          "x-iw-gateway-auth": "test-gateway-secret",
          "x-tenant-id": "tenant-server",
          "x-user-id": "user-server",
          "x-user-role": "member",
          "x-oauth-scope": "continuity:read",
        },
        body: JSON.stringify({ arguments: {} }),
      },
      { ...env, GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret" } as any
    );

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "unknown_public_tool" });
  });

  it("enforces semantic tool scopes before dispatch", async () => {
    const res = await app.request(
      "/v1/continuity-bridge/tools/approve_action",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-worker": "spineworkspace-gateway",
          "x-iw-gateway-auth": "test-gateway-secret",
          "x-tenant-id": "tenant-server",
          "x-user-id": "user-server",
          "x-user-role": "member",
          "x-oauth-scope": "continuity:read",
        },
        body: JSON.stringify({ arguments: { execution_plan_ref: "plan-1" } }),
      },
      { ...env, GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret" } as any
    );

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "insufficient_scope" });
  });

  it("retires the public raw kb.list_recent invoke surface", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/rest/v1/tenant_spine_config")) {
        return new Response(
          JSON.stringify([
            {
              depth_matrix_snapshot: { limit_flow_c_to_approved_memory: true },
            },
          ]),
          { status: 200 }
        );
      }
      return new Response("not-found", { status: 404 });
    }) as any;

    const knowledgeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toContain("/v1/knowledge/memories");
      return new Response(
        JSON.stringify({
          data: [
            {
              id: "memory-1",
              type: "decision",
              summary: "Approved risk decision",
              content: "Approved risk decision",
              tags: ["risk", "approved"],
              created_at: "2026-03-16T00:00:00.000Z",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const res = await app.request(
      "/invoke",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-MCP-Key": MCP_KEY,
          "x-tenant-id": "tenant-123",
          "x-user-id": "user-123",
        },
        body: JSON.stringify({
          request_id: "req-list-recent",
          actor: {
            tenant_id: "tenant-123",
            user_id: "user-123",
            roles: ["Admin"],
          },
          tool: {
            name: "kb.list_recent",
            arguments: {
              tenant_id: "tenant-123",
              limit: 5,
            },
          },
        }),
      },
      {
        ...env,
        SUPABASE_URL: "https://test.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "test-role-key",
        KNOWLEDGE: { fetch: knowledgeFetch },
        DB: {
          prepare: vi.fn(() => ({
            bind: vi.fn(() => ({
              first: vi.fn(() =>
                Promise.resolve({
                  depth_matrix_snapshot: JSON.stringify({
                    limit_flow_c_to_approved_memory: true,
                  }),
                })
              ),
            })),
          })),
        },
      } as any
    );

    expect(res.status).toBe(410);
    const body: any = await res.json();
    expect(body.error).toBe("deprecated_surface");
    expect(knowledgeFetch).not.toHaveBeenCalled();
  });

  it("retires the public raw kb.search invoke surface", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/rest/v1/tenant_spine_config")) {
        return new Response(
          JSON.stringify([
            {
              depth_matrix_snapshot: { flow_c_approved_only: true },
            },
          ]),
          { status: 200 }
        );
      }
      return new Response("not-found", { status: 404 });
    }) as any;

    const knowledgeFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toContain("/v1/knowledge/memories");
      expect(url).toContain("q=risk");
      return new Response(
        JSON.stringify({
          data: [
            {
              id: "memory-2",
              type: "insight",
              summary: "Risk flagged",
              content: "Risk flagged for account",
              tags: ["risk"],
              created_at: "2026-03-16T01:00:00.000Z",
              confidence: 0.88,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const res = await app.request(
      "/invoke",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${MCP_KEY}`,
          "x-tenant-id": "tenant-123",
          "x-user-id": "user-123",
        },
        body: JSON.stringify({
          request_id: "req-search",
          actor: {
            tenant_id: "tenant-123",
            user_id: "user-123",
            roles: ["Admin"],
          },
          tool: {
            name: "kb.search",
            arguments: {
              tenant_id: "tenant-123",
              q: "risk",
              limit: 5,
            },
          },
        }),
      },
      {
        ...env,
        SUPABASE_URL: "https://test.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "test-role-key",
        KNOWLEDGE: { fetch: knowledgeFetch },
        DB: {
          prepare: vi.fn(() => ({
            bind: vi.fn(() => ({
              first: vi.fn(() =>
                Promise.resolve({
                  depth_matrix_snapshot: JSON.stringify({
                    limit_flow_c_to_approved_memory: true,
                  }),
                })
              ),
            })),
          })),
        },
      } as any
    );

    expect(res.status).toBe(410);
    const body: any = await res.json();
    expect(body.error).toBe("deprecated_surface");
    expect(knowledgeFetch).not.toHaveBeenCalled();
  });

  it("serves Claude Desktop connector descriptor with valid SSE config", async () => {
    const res = await app.request(
      "/connectors/claude-desktop?transport=sse",
      { method: "GET" },
      {
        GATEWAY_URL: "https://gateway.spineworkspace.com",
        MCP_GATEWAY_URL: "https://mcp.spineworkspace.com",
        AUTH_ORIGIN: "https://auth.spineworkspace.com",
      } as any
    );

    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.host).toBe("claude-desktop");
    expect(body.transport).toBe("sse");
    expect(body.client_config.mcpServers.spineworkspace.url).toBe(
      "https://gateway.spineworkspace.com/mcp/sse"
    );
  });

  it("includes both ChatGPT and Claude Desktop in /config/mcp-server", async () => {
    const res = await app.request(
      "/config/mcp-server",
      { method: "GET" },
      {
        GATEWAY_URL: "https://gateway.spineworkspace.com",
        MCP_GATEWAY_URL: "https://mcp.spineworkspace.com",
        AUTH_ORIGIN: "https://auth.spineworkspace.com",
      } as any
    );

    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.mcp_server.chatgpt).toBeDefined();
    expect(body.mcp_server.claude_desktop).toBeDefined();
    expect(body.mcp_server.claude_desktop.host).toBe("claude-desktop");
  });
});
