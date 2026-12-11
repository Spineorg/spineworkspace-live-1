import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { chatgptConnectionMode, chatgptConnectorDescriptor } from "./chatgpt-connector";
import {
  createContinuityBridgeServer,
  dispatchBridgeTool,
  type ContinuityBridgeActor,
} from "./continuity-bridge";
import { toolsForDistributionProfile } from "./lib/oauth-scopes";

describe("ChatGPT Spine Network connection", () => {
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

  // Values as rendered by the config fabric for prod (platform-bindings url_rules).
  const prodBindings = {
    GATEWAY_URL: "https://gateway.spineworkspace.com",
    MCP_GATEWAY_URL: "https://mcp.spineworkspace.com",
    AUTH_ORIGIN: "https://auth.spineworkspace.com",
  };

  it("uses the canonical MCP resource for custom connectors before marketplace activation", () => {
    expect(chatgptConnectionMode(null)).toBe("custom");
    expect(chatgptConnectionMode("initiated")).toBe("custom");
    const descriptor = chatgptConnectorDescriptor({
      marketplaceStatus: "consent_required",
      bindings: prodBindings,
    });
    expect(descriptor.connection).toBe("custom");
    expect(descriptor.mcp_url).toBe("https://mcp.spineworkspace.com/mcp");
    expect(descriptor.custom_connector.server_url).toBe("https://mcp.spineworkspace.com/mcp");
    expect(descriptor.authorization_server).toBe("https://auth.spineworkspace.com");
    expect(descriptor.marketplace.status).toBe("unpublished");
    expect(descriptor.marketplace.direct_mcp_url).toBe("https://mcp.spineworkspace.com/mcp");
    expect(descriptor.unconfigured).toBeUndefined();
  });

  it("becomes a direct connection after the marketplace installation is active", () => {
    expect(chatgptConnectionMode("active")).toBe("direct");
    const descriptor = chatgptConnectorDescriptor({ marketplaceStatus: "active", bindings: prodBindings });
    expect(descriptor.connection).toBe("direct");
    expect(descriptor.mcp_url).toBe("https://mcp.spineworkspace.com/mcp");
    expect(descriptor.marketplace.status).toBe("published");
    expect(descriptor.instructions).toContain("same MCP server URL");
  });

  it("never invents hosts: missing config-fabric bindings are reported, not filled", () => {
    const descriptor = chatgptConnectorDescriptor({ marketplaceStatus: null });
    expect(descriptor.mcp_url).toBeNull();
    expect(descriptor.authorization_server).toBeNull();
    expect(descriptor.unconfigured).toEqual(["MCP_GATEWAY_URL", "AUTH_ORIGIN"]);
    const testEnv = chatgptConnectorDescriptor({
      bindings: { GATEWAY_URL: "https://gateway.test.spineworkspace.com/" },
    });
    expect(testEnv.custom_connector.server_url).toBeNull();
    expect(testEnv.unconfigured).toEqual(["MCP_GATEWAY_URL", "AUTH_ORIGIN"]);
  });

  it("uses existing OAuth deployment bindings without requiring API Gateway configuration", () => {
    const descriptor = chatgptConnectorDescriptor({ bindings: {
      OAUTH_RESOURCE: "https://mcp.test.spineworkspace.com",
      OAUTH_ISSUER: "https://auth.test.spineworkspace.com",
    } });
    expect(descriptor.mcp_url).toBe("https://mcp.test.spineworkspace.com/mcp");
    expect(descriptor.authorization_server).toBe("https://auth.test.spineworkspace.com");
    expect(descriptor.unconfigured).toBeUndefined();
  });

  it("does not advertise conflicting or malformed endpoint aliases", () => {
    const conflicting = chatgptConnectorDescriptor({ bindings: {
      MCP_GATEWAY_URL: "https://mcp.spineworkspace.com",
      OAUTH_RESOURCE: "https://mcp.test.spineworkspace.com",
      AUTH_ORIGIN: "https://auth.spineworkspace.com",
      OAUTH_ISSUER: "https://auth.test.spineworkspace.com",
    } });
    expect(conflicting.mcp_url).toBeNull();
    expect(conflicting.authorization_server).toBeNull();
    expect(conflicting.unconfigured).toEqual(["MCP_GATEWAY_URL", "AUTH_ORIGIN"]);
    for (const value of ["http://mcp.example.com", "https://user:password@mcp.example.com", "https://mcp.example.com?token=1", "https://mcp.example.com/mcp"]) {
      expect(chatgptConnectorDescriptor({ bindings: { MCP_GATEWAY_URL: value } }).mcp_url).toBeNull();
    }
  });

  it("extracts and preserves host_adapter: 'chatgpt' from direct OAuth tokens in verifyAuth", async () => {
    const { verifyAuth } = await import("./handlers/tools");
    const { signJWT } = await import("./lib/oauth-jwt");

    const token = await signJWT(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: "chatgpt-client-1",
        tenant_id: "tenant-chatgpt-1",
        role: "Member",
        scope: "continuity:read",
        host_adapter: "chatgpt",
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
    expect(auth?.tenant_id).toBe("tenant-chatgpt-1");
    expect(auth?.user_id).toBe("chatgpt-client-1");
    expect(auth?.host_adapter).toBe("chatgpt");
  });

  it("rejects untrusted caller x-host-adapter header on direct OAuth connection when token lacks host_adapter", async () => {
    const { verifyAuth } = await import("./handlers/tools");
    const { signJWT } = await import("./lib/oauth-jwt");

    const token = await signJWT(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: "user-attacker-direct",
        tenant_id: "tenant-direct-1",
        role: "Member",
        scope: "continuity:read",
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
      null,
      null,
      null,
      null,
      null,
      "chatgpt"
    );

    expect(auth).not.toBeNull();
    expect(auth?.tenant_id).toBe("tenant-direct-1");
    expect(auth?.user_id).toBe("user-attacker-direct");
    expect(auth?.host_adapter).toBeUndefined();
  });

  it("ignores untrusted caller x-host-adapter header and preserves verified JWT host_adapter claim", async () => {
    const { verifyAuth } = await import("./handlers/tools");
    const { signJWT } = await import("./lib/oauth-jwt");

    const token = await signJWT(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: "user-devin-direct",
        tenant_id: "tenant-direct-2",
        role: "Member",
        scope: "continuity:read",
        host_adapter: "devin",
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
      null,
      null,
      null,
      null,
      null,
      "chatgpt"
    );

    expect(auth).not.toBeNull();
    expect(auth?.host_adapter).toBe("devin");
  });

  it("preserves host_adapter: 'chatgpt' forwarded from trusted Gateway assertion in verifyAuth", async () => {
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
      "tenant-chatgpt-2",
      "chatgpt-client-2",
      null,
      "Member",
      "continuity:read",
      "test-gateway-secret",
      "chatgpt"
    );

    expect(auth).not.toBeNull();
    expect(auth?.tenant_id).toBe("tenant-chatgpt-2");
    expect(auth?.user_id).toBe("chatgpt-client-2");
    expect(auth?.host_adapter).toBe("chatgpt");
  });
});

describe("ChatGPT Host 1 Governed Context Flow & Memory Isolation", () => {
  function makeLog() {
    return {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    } as any;
  }

  function makeChatgptActor(overrides: Partial<ContinuityBridgeActor> = {}): ContinuityBridgeActor {
    return {
      tenant_id: "tenant-chatgpt-e2e",
      user_id: "user-chatgpt-123",
      roles: ["Member"],
      scope: "continuity:read continuity:think continuity:write continuity:approve",
      host_adapter: "chatgpt",
    workspace_id: "workspace-fixture",
      ...overrides,
    };
  }

  function makeMockContinuityEnv() {
    const mockEntities: Record<string, any[]> = {
      account: [
        {
          id: "acc-1",
          name: "Acme Enterprise",
          status: "active",
          data: JSON.stringify({ arr: 250000, tier: "enterprise" }),
          updated_at: "2026-10-21T10:00:00Z",
        },
      ],
      goal: [
        {
          id: "goal-1",
          name: "Net Expansion",
          status: "active",
          data: JSON.stringify({ target: 125 }),
          updated_at: "2026-10-21T10:00:00Z",
        },
      ],
      kpi: [
        {
          id: "kpi-ndr-1",
          name: "Net Dollar Retention",
          status: "on_track",
          data: JSON.stringify({ value: 118, benchmark: 110 }),
          updated_at: "2026-10-21T10:00:00Z",
        },
      ],
      priority: [
        {
          id: "prio-1",
          name: "Q4 Key Account Renewals",
          status: "open",
          data: JSON.stringify({ severity: "P0" }),
          updated_at: "2026-10-21T10:00:00Z",
        },
      ],
      department: [
        {
          id: "dept-cs-1",
          name: "Customer Success",
          status: "active",
          data: JSON.stringify({ lead: "user-cs-lead" }),
          updated_at: "2026-10-21T10:00:00Z",
        },
      ],
      product: [
        {
          id: "prod-spine-1",
          name: "Spine Fabric",
          status: "ga",
          data: JSON.stringify({ version: "2.4" }),
          updated_at: "2026-10-21T10:00:00Z",
        },
      ],
      work: [
        {
          id: "work-renewal-1",
          name: "Execute Acme Renewal",
          status: "active",
          data: JSON.stringify({ owner: "user-csm-1", stage: "contract_review" }),
          updated_at: "2026-10-21T10:00:00Z",
        },
      ],
    };

    const mockSignals = [
      {
        id: "sig-churn-1",
        tenant_id: "tenant-chatgpt-e2e",
        signal_type: "kpi_anomaly",
        workspace: "cs",
        source_entity_id: "kpi-ndr-1",
        processed: 0,
        proposal_id: null,
        payload: JSON.stringify({ metric: "ndr", anomaly_score: 0.85 }),
        created_at: "2026-10-21T11:00:00Z",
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
                id: "mem-org-strategy",
                topic: "Expansion Strategy",
                content: "Prioritize enterprise customer retention and expansion",
                category: "strategy",
                governanceState: "approved",
                updatedAt: "2026-10-20T12:00:00Z",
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

  it("exposes all 5 context tools to ChatGPT in toolsForDistributionProfile", () => {
    const allKnownTools = [
      "get_my_continuity",
      "get_active_context",
      "get_my_focus",
      "get_context",
      "get_changes",
      "get_related",
      "get_history",
      "get_commitments",
      "get_decisions",
      "get_permitted_memory",
      "get_relevant_knowledge",
      "ask_twin",
      "assign_twin",
      "get_prepared_work",
      "get_available_actions",
      "prepare_action",
      "get_action_plan",
      "approve_action",
      "store_in_spine",
      "get_goals",
      "get_kpis",
      "get_signals",
      "get_work",
      "get_evidence",
      "get_business_context",
      "get_context_continuity",
      "get_entity_detail",
      "get_change_impact",
      "get_impact_summary",
      "project_context",
      "relay_state",
      "handoff_agent",
      "delegate_action",
      "fetch_secret_refs",
    ].map((name) => ({ name }));

    const chatgptTools = toolsForDistributionProfile("chatgpt", allKnownTools);
    const exposed = new Set(chatgptTools.map((t) => t.name));

    expect(chatgptTools).toHaveLength(29);
    expect(exposed.has("get_business_context")).toBe(true);
    expect(exposed.has("get_kpis")).toBe(true);
    expect(exposed.has("get_signals")).toBe(true);
    expect(exposed.has("get_work")).toBe(true);
    expect(exposed.has("get_permitted_memory")).toBe(true);

    // Internal tools remain hidden
    expect(exposed.has("project_context")).toBe(false);
    expect(exposed.has("relay_state")).toBe(false);
    expect(exposed.has("handoff_agent")).toBe(false);
    expect(exposed.has("delegate_action")).toBe(false);
    expect(exposed.has("fetch_secret_refs")).toBe(false);
  });

  it("dispatches get_business_context and returns full governed business context bundle", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeChatgptActor();
    const result = (await dispatchBridgeTool(
      "get_business_context",
      { limit_per_class: 5 },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(result.profile.name).toBe("Acme Enterprise");
    expect(result.goals).toHaveLength(1);
    expect(result.goals[0].name).toBe("Net Expansion");
    expect(result.kpis).toHaveLength(1);
    expect(result.kpis[0].id).toBe("kpi-ndr-1");
    expect(result.kpis[0].data.value).toBe(118);
    expect(result.priorities).toHaveLength(1);
    expect(result.priorities[0].name).toBe("Q4 Key Account Renewals");
    expect(result.departments).toHaveLength(1);
    expect(result.departments[0].name).toBe("Customer Success");
    expect(result.products).toHaveLength(1);
    expect(result.products[0].name).toBe("Spine Fabric");
    expect(result.active_work).toHaveLength(1);
    expect(result.active_work[0].name).toBe("Execute Acme Renewal");
    expect(result.live_signals).toHaveLength(1);
    expect(result.live_signals[0].signal_type).toBe("kpi_anomaly");
  });

  it("dispatches get_kpis and returns structured KPI metrics", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeChatgptActor();
    const result = (await dispatchBridgeTool(
      "get_kpis",
      { limit: 10 },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(result.count).toBe(1);
    expect(result.kpis[0].id).toBe("kpi-ndr-1");
    expect(result.kpis[0].status).toBe("on_track");
    expect(result.kpis[0].data.value).toBe(118);
    expect(result.kpis[0].data.benchmark).toBe(110);
  });

  it("dispatches get_signals and queries D1 signals with status filtering", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeChatgptActor();
    const result = (await dispatchBridgeTool(
      "get_signals",
      { status: "all", limit: 10 },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(result.count).toBe(1);
    expect(result.signals[0].id).toBe("sig-churn-1");
    expect(result.signals[0].signal_type).toBe("kpi_anomaly");
    expect(result.signals[0].payload.anomaly_score).toBe(0.85);
  });

  it("dispatches get_work and returns active work items from Spine", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeChatgptActor();
    const result = (await dispatchBridgeTool(
      "get_work",
      { status: "active", limit: 10 },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(result.count).toBe(1);
    expect(result.work[0].id).toBe("work-renewal-1");
    expect(result.work[0].status).toBe("active");
    expect(result.work[0].data.owner).toBe("user-csm-1");
  });

  it("dispatches get_permitted_memory and returns approved memories while isolating staging", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeChatgptActor();
    const result = (await dispatchBridgeTool(
      "get_permitted_memory",
      {},
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(result.memory).toHaveLength(1);
    expect(result.memory[0].id).toBe("mem-org-strategy");
    expect(result.memory[0].summary).toBe("Prioritize enterprise customer retention and expansion");
    expect(result.memory[0].evidenceRefs[0].source).toBe("continuity:org");
  });

  it("enforces Zero Auto-Promote in store_in_spine host observations (ai:mcp: source and flow_type C)", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeChatgptActor();
    const result = (await dispatchBridgeTool(
      "store_in_spine",
      {
        content_type: "insight",
        source_plane: "host",
        host: "chatgpt",
        provider: "salesforce",
        provider_object_type: "opportunity",
        provider_object_id: "006xx0000012345",
        title: "Closed Won Expansion Deal",
        body: "Enterprise tier expansion closed by account team",
        observation: { stage: "Closed Won", amount: 250000 },
        capability_id: "crm.opportunity.read",
      },
      env as any,
      actor,
      makeLog()
    )) as any;

    expect(result.status).toBe("observation_queued");
    expect(result.provider).toBe("salesforce");
    expect(result.host).toBe("chatgpt");

    expect(env.queueSend).toHaveBeenCalledOnce();
    const envelope = env.queueSend.mock.calls[0][0] as any;

    // AI Origin and Flow C stamping prevents auto-promotion to approved org memory
    expect(envelope.source).toBe("ai:mcp:salesforce");
    expect(envelope.source.startsWith("ai:")).toBe(true);
    expect(envelope.source_type).toBe("host_observation");
    expect(envelope.payload.flow_type).toBe("C");
    expect(envelope.payload.flow).toBe("C");
    expect(envelope.payload.source_system).toBe("salesforce");
    expect(envelope.metadata.flow_type).toBe("C");
    expect(envelope.payload._host).toBe("chatgpt");
    expect(envelope.tenant_id).toBe("tenant-chatgpt-e2e");
  });

  it("executes context tools over MCP protocol InMemoryTransport with ChatGPT actor claims", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeChatgptActor();
    const server = createContinuityBridgeServer(actor, env as any, makeLog());

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "chatgpt-host-client", version: "1.0.0" });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    try {
      const toolList = await client.listTools();
      const toolNames = toolList.tools.map((t) => t.name);

      expect(toolNames).toContain("get_business_context");
      expect(toolNames).toContain("get_kpis");
      expect(toolNames).toContain("get_signals");
      expect(toolNames).toContain("get_work");
      expect(toolNames).toContain("get_permitted_memory");

      // Execute get_business_context over MCP wire
      const response: any = await client.callTool({
        name: "get_business_context",
        arguments: { limit_per_class: 5 },
      });

      expect(response.isError).toBeFalsy();
      const content = JSON.parse(response.content[0].text);
      expect(content.profile.name).toBe("Acme Enterprise");
      expect(content.goals).toHaveLength(1);
      expect(content.kpis).toHaveLength(1);
      expect(content.live_signals).toHaveLength(1);
    } finally {
      await client.close();
    }
  });

  it("rejects context tool execution over MCP wire when token scope lacks continuity:read", async () => {
    const env = makeMockContinuityEnv();
    const actor = makeChatgptActor({ scope: "continuity:approve" });
    const server = createContinuityBridgeServer(actor, env as any, makeLog());

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "chatgpt-host-client", version: "1.0.0" });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    try {
      const response: any = await client.callTool({
        name: "get_business_context",
        arguments: {},
      });

      expect(response.isError).toBe(true);
      const content = JSON.parse(response.content[0].text);
      expect(content.error).toContain("Forbidden: insufficient scope");
    } finally {
      await client.close();
    }
  });
});
