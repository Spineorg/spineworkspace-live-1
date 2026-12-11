import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  claudeDesktopConnectorDescriptor,
  type ClaudeDesktopConnectorUrlBindings,
} from "./claude-desktop-connector";
import {
  createContinuityBridgeServer,
  dispatchBridgeTool,
  type ContinuityBridgeActor,
} from "./continuity-bridge";

describe("Claude Desktop Spine Network connection (Host 2)", () => {
  const privateKey = JSON.stringify({
    kty: "RSA",
    n: "tHFqV3Q9zlkvFsjTXm0bhlwDoND4OJSbmyahtehe-x_kGgYfzmF9oHFAD7ptrIDQCEcepjccDRvm-LdSZBshsnFyAYFmwbWU9G8nE5iIQ0lsZIRsUnDNDi6mr82GQOPYlRnJ5wHFrMajD5ApsmfrPiZYDAddb7Dv84ptaCKq1oQ4iOJ1UsN4PtMg3CajOjpP7VftU_r5b86OQYUp7gajzcaNAjw09-78QO7XA5GO4zO-BSzpI7dV8LfJMDfnYPc1XzHqd3kqbzoBYp1X97nGXGPwKLlSab1IfXsl3crfmqc1CCd4EGCE4dDFstt3eBErdQfSRRjLeZhA5XwUyYQ3Hw",
    e: "AQAB",
    d: "EHGvi8XDpiz5fh2SKa5OzllPWVYB8QIWBjcokI_bLA6VdoutVV0MGlWHzYcjXI-mpcJ5eBNYopcy3uKyBv5z_TOafKmiyC94oigJCx-g92TXFHf--SpffZXhye60d_BrufbOMBe4wIyfqpjsO959kT3kU0BOkxGwZGTuoIlcQU1G7svU_avxc5ykeB-faI64b9dHmaaiWoElcApJBv9aBee49fWy2J18h-mEn7rubII-zPhR0rULGafaNf0o5JFX7tH2IXvFuwVdPOVhA6j6aK1KWvvIRAxG6kyEw8QEqU_s75AImNXWXK7DQnPdCMMR59OjLh4sNOG8nAXqHQvicQ",
    p: "8-ps3LbmucMMZH8Z49YmkNvPkyTYfjpURj2knnVOC4mOS5h0AiHqWlRT7fEoselAlDe4Zj2nNSQhuKTZ4LZ9DNYMGQywB7JVtMQzwaJ6lzxknln94QTL8ZTgkcspO3Rv4jFBT3EhnJt1E1oDse-ymVCK5AevJb8FXATG-np-zJE",
    q: "vWH32EgnRxt680f6h4hVdK1JtdmR4eGuJe5UL8Z1YnDZ5eoADrtXzVlTSNw_7BwPyFgRvfv-QzAzvgopdaD5DfmaiVLfSWjE06BhD7LAxxxo49oVxCuXDMYJnNN7XhjGWOI3WyRRLhOaV_X-xxIFFkBIbEoVxZLijjgEwg4gYK8",
    dp: "q3xZZSPCO0ACanVhwmlBW_7uhUkWXEiuD2QvZKicYkgnnsZkaUtm9HLtPxCZx9tx58L1Bgy6jgYFH0fnVrF2YZvrjYD6Ea8zyo9WxABzp_hx1VL3x0gUCpjc-iOXrZFDSAfRHwUu2GgDe8OBbYxUSK3zuDYe0a7nGbbSHjAZDcE",
    dq: "c6nTzxoyMvGLo-3ACuqvFnWHYTMiL8y_qZbnf847fwXhbtP9eQHeXCJEBWnO-Isi8H8pRtkSr0JPN6_JJnhL48cgJOKiUJlWLNH0tbu8lV66iP528LqWpEyHLmrTG-MRsNNob5e8pOGAEFzDYB2XUcGs-cY9ic9t4uI_ta0fBS0",
    qi: "ebfxD62OtmMD_8G8WzYG57NUdSIpOBtOyOa1gL1xpXVupOBQ-n8GHGISPqX__mIqMmoLgJ-sGxQY8Cx-uyfI2jFOa_4K32cKHG3BlQruKtGRIFSl7f4KwZ5u6ZjdhH_MQ-mJSynuFZ9KW9yJFEPVizYKy_zZ3ttdHwugrXtlVNQ",
    kid: "iw-oauth-key-1",
    alg: "RS256",
    use: "sig",
  });

  const publicJwk = JSON.stringify({
    kty: "RSA",
    n: "tHFqV3Q9zlkvFsjTXm0bhlwDoND4OJSbmyahtehe-x_kGgYfzmF9oHFAD7ptrIDQCEcepjccDRvm-LdSZBshsnFyAYFmwbWU9G8nE5iIQ0lsZIRsUnDNDi6mr82GQOPYlRnJ5wHFrMajD5ApsmfrPiZYDAddb7Dv84ptaCKq1oQ4iOJ1UsN4PtMg3CajOjpP7VftU_r5b86OQYUp7gajzcaNAjw09-78QO7XA5GO4zO-BSzpI7dV8LfJMDfnYPc1XzHqd3kqbzoBYp1X97nGXGPwKLlSab1IfXsl3crfmqc1CCd4EGCE4dDFstt3eBErdQfSRRjLeZhA5XwUyYQ3Hw",
    e: "AQAB",
    kid: "iw-oauth-key-1",
    alg: "RS256",
    use: "sig",
  });

  const prodBindings: ClaudeDesktopConnectorUrlBindings = {
    GATEWAY_URL: "https://gateway.spineworkspace.com",
    MCP_GATEWAY_URL: "https://mcp.spineworkspace.com",
    AUTH_ORIGIN: "https://auth.spineworkspace.com",
  };

  it("generates valid SSE claude_desktop_config.json descriptor", () => {
    const descriptor = claudeDesktopConnectorDescriptor({
      bindings: prodBindings,
      transport: "sse",
      apiKeyEnvVar: "SPINE_CLAUDE_ACCESS_TOKEN",
    });

    expect(descriptor.host).toBe("claude-desktop");
    expect(descriptor.host_family).toBe("claude");
    expect(descriptor.transport).toBe("sse");
    expect(descriptor.mcp_url).toBe("https://gateway.spineworkspace.com/mcp/sse");
    expect(descriptor.required_claims.host_adapter).toBe("claude-desktop");

    const clientConfig = descriptor.client_config.mcpServers.spineworkspace as any;
    expect(clientConfig.url).toBe("https://gateway.spineworkspace.com/mcp/sse");
    expect(clientConfig.headers.Authorization).toBe("Bearer ${SPINE_CLAUDE_ACCESS_TOKEN}");
    expect(clientConfig.headers["x-host-adapter"]).toBe("claude-desktop");
    expect(descriptor.unconfigured).toBeUndefined();
  });

  it("generates stdio claude_desktop_config.json descriptor when requested", () => {
    const descriptor = claudeDesktopConnectorDescriptor({
      bindings: prodBindings,
      transport: "stdio",
      apiKeyEnvVar: "SPINE_CLAUDE_TOKEN",
    });

    expect(descriptor.transport).toBe("stdio");
    const clientConfig = descriptor.client_config.mcpServers.spineworkspace as any;
    expect(clientConfig.command).toBe("npx");
    expect(clientConfig.args).toContain("https://gateway.spineworkspace.com/mcp");
    expect(clientConfig.env.SPINE_CLAUDE_TOKEN).toBe("${SPINE_CLAUDE_TOKEN}");
  });

  it("reports unconfigured environment variables without fabricating URLs", () => {
    const descriptor = claudeDesktopConnectorDescriptor({ bindings: {} });
    expect(descriptor.mcp_url).toBeNull();
    expect(descriptor.unconfigured).toEqual(["GATEWAY_URL", "MCP_GATEWAY_URL", "AUTH_ORIGIN"]);
  });

  it("extracts and preserves host_adapter: 'claude-desktop' from direct OAuth tokens in verifyAuth", async () => {
    const { verifyAuth } = await import("./handlers/tools");
    const { signJWT } = await import("./lib/oauth-jwt");

    const token = await signJWT(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: "claude-desktop-client-1",
        tenant_id: "tenant-claude-1",
        role: "Member",
        scope: "continuity:read",
        host_adapter: "claude-desktop",
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      privateKey
    );

    const log = { info: () => {}, warn: () => {}, error: () => {} };
    const auth = await verifyAuth(
      `Bearer ${token}`,
      null,
      false,
      log as any,
      {
        OAUTH_ISSUER: "https://auth.spineworkspace.com",
        OAUTH_RESOURCE: "https://mcp.spineworkspace.com",
        OAUTH_PUBLIC_JWK: publicJwk,
      },
      null,
      null
    );

    expect(auth).not.toBeNull();
    expect(auth?.tenant_id).toBe("tenant-claude-1");
    expect(auth?.user_id).toBe("claude-desktop-client-1");
    expect(auth?.host_adapter).toBe("claude-desktop");
  });

  it("preserves host_adapter: 'claude-desktop' forwarded from trusted Gateway assertion in verifyAuth", async () => {
    const { verifyAuth } = await import("./handlers/tools");
    const log = { info: () => {}, warn: () => {}, error: () => {} };
    const auth = await verifyAuth(
      null,
      null,
      true,
      log as any,
      {
        GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
      },
      "tenant-claude-2",
      "claude-desktop-client-2",
      null,
      "Member",
      "continuity:read",
      "test-gateway-secret",
      "claude-desktop"
    );

    expect(auth).not.toBeNull();
    expect(auth?.tenant_id).toBe("tenant-claude-2");
    expect(auth?.user_id).toBe("claude-desktop-client-2");
    expect(auth?.host_adapter).toBe("claude-desktop");
  });
});

describe("Claude Desktop Host 2 Governed Context Flow & Execution", () => {
  function makeLog() {
    return {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    } as any;
  }

  function makeClaudeActor(overrides: Partial<ContinuityBridgeActor> = {}): ContinuityBridgeActor {
    return {
      tenant_id: "tenant-claude-e2e",
      user_id: "user-claude-456",
      roles: ["Member"],
      scope: "continuity:read continuity:think continuity:write continuity:approve",
      host_adapter: "claude-desktop",
    workspace_id: "workspace-fixture",
      ...overrides,
    };
  }

  function makeMockContinuityEnv() {
    const mockEntities: Record<string, any[]> = {
      account: [
        {
          id: "acc-1",
          name: "Linear Corp",
          status: "active",
          data: JSON.stringify({ arr: 180000, tier: "enterprise" }),
          updated_at: "2026-10-22T10:00:00Z",
        },
      ],
      goal: [
        {
          id: "goal-1",
          name: "Engineering Velocity",
          status: "active",
          data: JSON.stringify({ target: 85 }),
          updated_at: "2026-10-22T10:00:00Z",
        },
      ],
      kpi: [
        {
          id: "kpi-cycle-1",
          name: "PR Cycle Time",
          status: "on_track",
          data: JSON.stringify({ value: 14.5, benchmark: 24 }),
          updated_at: "2026-10-22T10:00:00Z",
        },
      ],
      priority: [
        {
          id: "prio-1",
          name: "Auth Verification Latency",
          status: "open",
          data: JSON.stringify({ severity: "P1" }),
          updated_at: "2026-10-22T10:00:00Z",
        },
      ],
      department: [
        {
          id: "dept-eng-1",
          name: "Core Engineering",
          status: "active",
          data: JSON.stringify({ lead: "lead-eng-1" }),
          updated_at: "2026-10-22T10:00:00Z",
        },
      ],
      product: [
        {
          id: "prod-spine-core",
          name: "Spine Runtime",
          status: "ga",
          data: JSON.stringify({ version: "3.0" }),
          updated_at: "2026-10-22T10:00:00Z",
        },
      ],
      work: [
        {
          id: "work-eng-101",
          name: "Refactor Gateway Headers",
          status: "active",
          data: JSON.stringify({ owner: "user-eng-1", branch: "dev" }),
          updated_at: "2026-10-22T10:00:00Z",
        },
      ],
    };

    const mockSignals = [
      {
        id: "sig-perf-1",
        tenant_id: "tenant-claude-e2e",
        signal_type: "kpi_anomaly",
        workspace: "eng",
        source_entity_id: "kpi-cycle-1",
        processed: 0,
        proposal_id: null,
        payload: JSON.stringify({ cycle_time_hours: 14.5 }),
        created_at: "2026-10-22T08:00:00Z",
      },
    ];

    const continuityFetch = vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname === "/v1/continuity/entity-read") {
        const type = url.searchParams.get("entity_type") || "";
        const rows = mockEntities[type] || [];
        return Response.json({ rows });
      }
      if (url.pathname === "/v1/continuity/assemble") {
        return Response.json({
          scopes: {
            org: [
              {
                id: "mem-org-pattern",
                topic: "Host-First Resolution Standard",
                content: "Host-connected tools resolve through owning_host precedence.",
                category: "architecture",
                governanceState: "approved",
                updatedAt: "2026-10-22T09:00:00Z",
              },
            ],
            team: [],
            role: [],
            personal: [],
          },
        });
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    });

    const queueSend = vi.fn(async (_envelope: any) => {});

    const mockDb = {
      prepare: vi.fn((query: string) => ({
        bind: vi.fn((..._args: any[]) => ({
          all: vi.fn(async () => {
            if (query.includes("FROM signals")) {
              return { results: mockSignals };
            }
            return { results: [] };
          }),
          first: vi.fn(async () => null),
          run: vi.fn(async () => ({ success: true })),
        })),
      })),
    };

    return {
      CONTINUITY: { fetch: continuityFetch }, CONTINUITY_MEMORY: { fetch: continuityFetch },
      DB: mockDb,
      PIPELINE_QUEUE: { send: queueSend },
      queueSend,
      GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-secret",
    };
  }

  it("dispatches get_business_context and returns full governed business context for Claude Desktop", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeClaudeActor();
    const result = (await dispatchBridgeTool(
      "get_business_context",
      { limit_per_class: 5 },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(result.profile.name).toBe("Linear Corp");
    expect(result.goals).toHaveLength(1);
    expect(result.goals[0].name).toBe("Engineering Velocity");
    expect(result.kpis).toHaveLength(1);
    expect(result.kpis[0].id).toBe("kpi-cycle-1");
    expect(result.live_signals).toHaveLength(1);
    expect(result.active_work).toHaveLength(1);
    expect(result.active_work[0].name).toBe("Refactor Gateway Headers");
  });

  it("dispatches get_kpis and get_signals correctly for Claude Desktop", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeClaudeActor();
    const kpisResult = (await dispatchBridgeTool(
      "get_kpis",
      { limit: 5 },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(kpisResult.count).toBe(1);
    expect(kpisResult.kpis[0].id).toBe("kpi-cycle-1");

    const signalsResult = (await dispatchBridgeTool(
      "get_signals",
      { status: "all", limit: 5 },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(signalsResult.count).toBe(1);
    expect(signalsResult.signals[0].id).toBe("sig-perf-1");
  });

  it("enforces Zero Auto-Promote in store_in_spine observations from Claude Desktop", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeClaudeActor();
    const result = (await dispatchBridgeTool(
      "store_in_spine",
      {
        content_type: "insight",
        source_plane: "host",
        host: "claude-desktop",
        provider: "github",
        provider_object_type: "pull_request",
        provider_object_id: "PR-652",
        title: "Promoted Staging to Production Main",
        body: "Host 1 and Host 2 architecture promoted into main branch.",
        observation: { merged: true, pr_number: 652 },
        capability_id: "code.pr.read",
      },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(result.status).toBe("observation_queued");
    expect(result.provider).toBe("github");
    expect(result.host).toBe("claude-desktop");

    expect(env.queueSend).toHaveBeenCalledOnce();
    const envelope = env.queueSend.mock.calls[0][0] as any;

    // Zero Auto-Promote: Stamped with AI source and Flow C for triage gate
    expect(envelope.source).toBe("ai:mcp:github");
    expect(envelope.source.startsWith("ai:")).toBe(true);
    expect(envelope.payload._host).toBe("claude-desktop");
    expect(envelope.metadata.flow_type).toBe("C");
  });

  it("executes get_permitted_memory over MCP protocol InMemoryTransport with Claude Desktop actor claims", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeClaudeActor();
    const server = createContinuityBridgeServer(actor, env as any, makeLog());

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "claude-desktop-client", version: "1.0.0" });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    try {
      const toolList = await client.listTools();
      const toolNames = toolList.tools.map((t) => t.name);

      expect(toolNames).toContain("get_business_context");
      expect(toolNames).toContain("get_kpis");
      expect(toolNames).toContain("get_signals");
      expect(toolNames).toContain("get_work");
      expect(toolNames).toContain("get_permitted_memory");

      const response: any = await client.callTool({
        name: "get_permitted_memory",
        arguments: {},
      });

      expect(response.isError).toBeFalsy();
      const content = JSON.parse(response.content[0].text);
      expect(content.memory).toHaveLength(1);
      expect(content.memory[0].id).toBe("mem-org-pattern");
    } finally {
      await client.close();
    }
  });
});
