import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  ListTasksResultSchema,
  GetTaskResultSchema,
} from "@modelcontextprotocol/sdk/types.js";

import {
  createSpineMcpServer,
  getSpineNetworkDiscovery,
  createSpineMcpHttpTransport,
} from "./index.js";

const TOOL_CALLS: Array<{ name: string; args: Record<string, unknown> }> = [
  { name: "get_my_continuity", args: {} },
  { name: "get_active_context", args: {} },
  { name: "get_my_focus", args: {} },
  { name: "get_context", args: { context_type: "account", context_id: "acct_123" } },
  { name: "get_changes", args: { context_id: "acct_123", limit: 10 } },
  { name: "get_related", args: { context_type: "account", context_id: "acct_123" } },
  { name: "get_history", args: {} },
  { name: "get_commitments", args: {} },
  { name: "get_decisions", args: {} },
  { name: "get_permitted_memory", args: {} },
  { name: "get_relevant_knowledge", args: { query: "renewal risk", limit: 5 } },
  { name: "ask_twin", args: { question: "What changed?" } },
  { name: "assign_twin", args: { objective: "Prepare the renewal review" } },
  { name: "get_prepared_work", args: {} },
  { name: "get_available_actions", args: {} },
  {
    name: "prepare_action",
    args: { capability_id: "crm.account.update", intent: "Update the renewal stage" },
  },
  { name: "get_action_plan", args: { execution_plan_ref: "plan_123" } },
  { name: "approve_action", args: { execution_plan_ref: "plan_123" } },
  {
    name: "store_in_spine",
    args: { content_type: "decision", title: "Renewal owner", body: "Assign to Maya" },
  },
  { name: "get_goals", args: { limit: 10 } },
  { name: "get_kpis", args: { limit: 10 } },
  { name: "get_signals", args: { status: "active", limit: 10 } },
  { name: "get_work", args: { status: "active", limit: 10 } },
  { name: "get_evidence", args: { entity_id: "acct_123", limit: 10 } },
  { name: "get_business_context", args: { limit_per_class: 10 } },
  { name: "get_context_continuity", args: { limit: 10 } },
  { name: "get_entity_detail", args: { entity_id: "acct_123" } },
  { name: "get_change_impact", args: { entity_id: "acct_123" } },
  { name: "get_impact_summary", args: { window_hours: 24, limit: 10 } },
];

async function connectClient() {
  const server = createSpineMcpServer({
    gatewayUrl: "https://gateway.example.test",
    apiKey: "access-token",
    tenantId: "tenant-123",
  });
  const client = new Client({ name: "spine-network-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return { client, server };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("IW-Spine-Network public entry contract", () => {
  it("publishes exactly the frozen 29 tools with marketplace permission annotations", async () => {
    const { client, server } = await connectClient();

    try {
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name)).toEqual(TOOL_CALLS.map((tool) => tool.name));
      expect(tools).toHaveLength(29);
      for (const tool of tools) {
        expect(tool.annotations?.title).toEqual(expect.any(String));
        expect(tool.annotations?.readOnlyHint).toEqual(expect.any(Boolean));
        expect(tool.annotations?.destructiveHint).toEqual(expect.any(Boolean));
        expect(tool.annotations?.openWorldHint).toBe(false);
      }
      expect(
        tools.filter((tool) => tool.annotations?.readOnlyHint === false).map((tool) => tool.name)
      ).toEqual(["ask_twin", "assign_twin", "prepare_action", "approve_action", "store_in_spine"]);
      expect(
        tools.filter((tool) => tool.annotations?.destructiveHint === true).map((tool) => tool.name)
      ).toEqual(["prepare_action", "approve_action", "store_in_spine"]);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("advertises and forwards host observation fields without changing their payload", async () => {
    const observation = { content_type: "context", title: "Renewal", body: "Observed in host CRM", source_plane: "host", host: "chatgpt", provider: "hubspot", provider_object_type: "account", provider_object_id: "crm-42", observed_at: "2026-10-27T00:00:00.000Z", observation: { arr: 48000 } };
    const requests: Request[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      requests.push(new Request(input, init)); return Response.json({ status: "observation_queued" });
    });
    const { client, server } = await connectClient();
    try {
      const tools = (await client.listTools()).tools;
      const schema = tools.find(t => t.name === "store_in_spine")?.inputSchema;
      for (const field of ["source_plane", "provider", "provider_object_id", "observed_at", "observation"]) expect(schema?.properties?.[field]).toBeDefined();
      const result = await client.callTool({ name: "store_in_spine", arguments: observation });
      expect(result.isError).not.toBe(true);
      expect(await requests[0].json()).toEqual({ arguments: observation });
    } finally { await client.close(); await server.close(); }
  });

  it("routes every public tool through the authenticated Gateway semantic endpoint", async () => {
    const requests: Request[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request);
      const tool = new URL(request.url).pathname.split("/").at(-1);
      return Response.json({ tool, accepted: true });
    });
    const { client, server } = await connectClient();

    try {
      for (const tool of TOOL_CALLS) {
        const result = await client.callTool({ name: tool.name, arguments: tool.args });
        const content = result.content as Array<{ type: string; text?: string }>;
        expect(result.isError).not.toBe(true);
        expect(JSON.parse(String(content[0]?.text))).toEqual({
          tool: tool.name,
          accepted: true,
        });
      }

      expect(requests).toHaveLength(29);
      for (const [index, request] of requests.entries()) {
        const tool = TOOL_CALLS[index];
        expect(request.method).toBe("POST");
        expect(request.url).toBe(
          `https://gateway.example.test/api/v1/spine-network/tools/${tool.name}`
        );
        expect(request.headers.get("authorization")).toBe("Bearer access-token");
        expect(request.headers.get("x-tenant-id")).toBe("tenant-123");
        expect(await request.json()).toEqual({ arguments: tool.args });
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("returns an MCP tool error when the Gateway rejects a call", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ error: "insufficient_scope" }, { status: 403 })
    );
    const { client, server } = await connectClient();

    try {
      const result = await client.callTool({ name: "get_my_continuity", arguments: {} });
      const content = result.content as Array<{ type: string; text?: string }>;

      expect(result.isError).toBe(true);
      expect(String(content[0]?.text)).toContain("Gateway error 403");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("publishes candidate ACIE RAG tools when enableAcieRagTools: true without altering default 29 ratified tools", async () => {
    const server = createSpineMcpServer({
      gatewayUrl: "https://gateway.example.test",
      enableAcieRagTools: true,
    });
    const client = new Client({ name: "spine-rag-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      // 29 ratified + 4 candidate ACIE RAG tools = 33 tools
      expect(tools).toHaveLength(33);
      const toolNames = tools.map((t) => t.name);
      expect(toolNames).toContain("rag_ingest_document");
      expect(toolNames).toContain("rag_hybrid_search");
      expect(toolNames).toContain("rag_get_entity_knowledge_graph");
      expect(toolNames).toContain("rag_synthesize_context");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("exposes canonical server discovery with protocol 2026-07-28 and dual transports", () => {
    const discovery = getSpineNetworkDiscovery({
      gatewayUrl: "https://gateway.spineworkspace.com",
    });

    expect(discovery.name).toBe("spineworkspace-network");
    expect(discovery.version).toBe("2.0.0");
    expect(discovery.protocolSpecification).toBe("2026-07-28");
    expect(discovery.supportedTransports).toEqual(["stdio", "streamable-http"]);
    expect(discovery.capabilities.toolsCount).toBe(29);
    expect(discovery.capabilities.candidateRagToolsCount).toBe(4);
    expect(discovery.capabilities.tasksExtension).toBe(true);
    expect(discovery.capabilities.governedExecution).toBe(true);
    expect(discovery.endpoints.streamableHttpPath).toBe("/mcp");
    expect(discovery.endpoints.authUrl).toBe("https://auth.spineworkspace.com");
  });

  it("initializes Web Standard Streamable HTTP transport for remote host connections", () => {
    const transport = createSpineMcpHttpTransport({
      sessionIdGenerator: () => "sess_test_123",
      enableJsonResponse: true,
    });

    expect(transport).toBeDefined();
    expect(typeof transport.handleRequest).toBe("function");
    expect(typeof transport.start).toBe("function");
    expect(typeof transport.close).toBe("function");
  });

  it("supports MCP Tasks extension listing and detail queries routed to Gateway work items", async () => {
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = new URL(typeof input === "string" ? input : (input as Request).url);
      if (url.pathname === "/api/v1/work") {
        return Response.json({
          items: [
            {
              id: "work_renewal_001",
              title: "Acme Renewal Review",
              status: "active",
              description: "Customer Zero renewal work item",
              created_at: "2026-10-14T10:00:00Z",
              updated_at: "2026-10-14T10:30:00Z",
            },
          ],
        });
      }
      if (url.pathname.startsWith("/api/v1/work/work_renewal_001")) {
        return Response.json({
          id: "work_renewal_001",
          title: "Acme Renewal Review",
          status: "blocked",
          description: "Customer Zero renewal work item waiting approval",
          created_at: "2026-10-14T10:00:00Z",
          updated_at: "2026-10-14T11:00:00Z",
        });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    });

    const { client, server } = await connectClient();

    try {
      // List tasks
      const listResult = await client.request(
        { method: "tasks/list", params: {} },
        ListTasksResultSchema
      );
      const tasks = listResult.tasks;
      expect(tasks).toHaveLength(1);
      expect(tasks[0]?.taskId).toBe("work_renewal_001");
      expect(tasks[0]?.status).toBe("working");

      // Get task detail
      const getResult = await client.request(
        { method: "tasks/get", params: { taskId: "work_renewal_001" } },
        GetTaskResultSchema
      );
      expect(getResult.taskId).toBe("work_renewal_001");
      expect(getResult.status).toBe("input_required");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
