import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Server } from "@modelcontextprotocol/sdk/server";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import app from "./index";
import { MCP_JSON_LIMITS, readBoundedJsonObject } from "./json-admission";
import { handleMcpRequest } from "./mcp-transport";
import { handleSseMessage } from "./mcp-sse-transport";

const encoder = new TextEncoder();
const servers: Server[] = [];
function fixtureServer() {
  const server = new Server({ name: "admission-fixture", version: "1.0.0" }, { capabilities: { tools: {} } });
  const call = vi.fn(async () => ({ content: [{ type: "text" as const, text: "accepted" }] }));
  server.setRequestHandler(CallToolRequestSchema, call);
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
  const connect = vi.spyOn(server, "connect");
  servers.push(server);
  return { server, call, connect };
}
const rpc = (args: unknown = {}) => ({ jsonrpc: "2.0", id: "request-1", method: "tools/call", params: { name: "fixture", arguments: args } });
const request = (body: string) => new Request("https://mcp.example.test/mcp", { method: "POST", body });
function streamRequest(chunks: Uint8Array[], headers: Record<string, string> = {}) {
  let reads = 0;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (reads < chunks.length) controller.enqueue(chunks[reads++]);
      else controller.close();
    },
    cancel,
  }, { highWaterMark: 0 });
  const init = { method: "POST", body: stream, headers, duplex: "half" } as unknown as RequestInit;
  return { request: new Request("https://mcp.example.test/mcp", init), cancel, reads: () => reads };
}
const tooManyValues = JSON.stringify(rpc({ values: Array(MCP_JSON_LIMITS.maxNodes).fill(0) }));
const tooDeep = '{"value":' + '['.repeat(MCP_JSON_LIMITS.maxDepth) + '0' + ']'.repeat(MCP_JSON_LIMITS.maxDepth) + '}';

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network call in admission test"); }));
  for (const method of ["log", "info", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.close()));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

for (const [name, handle] of [["HTTP", handleMcpRequest], ["SSE", handleSseMessage]] as const) {
  describe(`${name} MCP admission`, () => {
    it.each([
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: "client-result", result: {} },
      { jsonrpc: "2.0", id: "client-error", error: { code: -32603, message: "Fixture error" } },
    ])("acknowledges messages that require no response with an empty 202", async body => {
      const f = fixtureServer();
      const response = await handle(request(JSON.stringify(body)), f.server);
      expect(response.status).toBe(202);
      expect(await response.text()).toBe("");
      expect(f.call).not.toHaveBeenCalled();
    }, 1000);
    it.each([{}, { unexpected: true }, { jsonrpc: "1.0", id: 1, method: "tools/list" }])(
      "rejects invalid JSON-RPC envelopes before connection", async body => {
        const f = fixtureServer();
        const response = await handle(request(JSON.stringify(body)), f.server);
        expect(response.status).toBe(400);
        expect(await response.text()).toContain('"code":-32600');
        expect(f.connect).not.toHaveBeenCalled();
      });
    it("preserves parse-error semantics", async () => {
      const response = await handle(request("{"), fixtureServer().server);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain('"code":-32700');
    });
    it("does not confuse a caller id with internal initialization", async () => {
      const f = fixtureServer();
      f.call.mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 30));
        return { content: [{ type: "text", text: "accepted" }] };
      });
      const response = await handle(request(JSON.stringify({ ...rpc(), id: "__internal_init__" })), f.server);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('accepted');
      expect(f.call).toHaveBeenCalledOnce();
    });
    it("preserves a valid call through the real SDK handler", async () => {
      const f = fixtureServer();
      const response = await handle(request(JSON.stringify(rpc({ text: 'brackets [] {} and escaped "quotes" and café' }))), f.server);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('accepted');
      expect(f.call).toHaveBeenCalledOnce();
    });
    it.each(["{", "null", JSON.stringify([rpc()])])("rejects malformed or unsupported root bodies before SDK dispatch", async body => {
      const f = fixtureServer();
      const response = await handle(request(body), f.server);
      expect(response.status).toBe(400);
      expect(f.connect).not.toHaveBeenCalled();
      expect(f.call).not.toHaveBeenCalled();
    });
    it.each([tooManyValues, tooDeep])("rejects excessive aggregate values and nesting before SDK validation", async body => {
      const f = fixtureServer();
      const response = await handle(request(body), f.server);
      expect(response.status).toBe(413);
      expect(f.connect).not.toHaveBeenCalled();
      expect(f.call).not.toHaveBeenCalled();
    });
    it.each<Record<string, string>>([{}, { "content-length": "1" }])("stops a chunked oversized body even without a trustworthy length", async headers => {
      const f = fixtureServer();
      const chunk = encoder.encode(" ".repeat(MCP_JSON_LIMITS.maxBytes / 2));
      const stream = streamRequest([chunk, chunk, chunk, chunk], headers);
      const response = await handle(stream.request, f.server);
      expect(response.status).toBe(413);
      expect(stream.reads()).toBe(3);
      expect(stream.cancel).toHaveBeenCalledOnce();
      expect(f.connect).not.toHaveBeenCalled();
    });
  });
}

describe("stream admission boundaries", () => {
  it("accepts valid requests at the byte and aggregate-value limits", async () => {
    const overhead = encoder.encode(JSON.stringify({ text: "" })).length;
    const body = JSON.stringify({ text: "a".repeat(MCP_JSON_LIMITS.maxBytes - overhead) });
    expect((await readBoundedJsonObject(request(body))).text).toHaveLength(MCP_JSON_LIMITS.maxBytes - overhead);
    const values = Array(MCP_JSON_LIMITS.maxNodes - 2).fill(0);
    expect((await readBoundedJsonObject(request(JSON.stringify({ values })))).values).toEqual(values);
  });
  it("rejects malformed UTF-8 without reading the remaining stream", async () => {
    const stream = streamRequest([Uint8Array.of(0xff), encoder.encode("unread tail")]);
    await expect(readBoundedJsonObject(stream.request)).rejects.toMatchObject({ code: "invalid_json", status: 400 });
    expect(stream.reads()).toBe(1);
    expect(stream.cancel).toHaveBeenCalledOnce();
  });
  it("handles split UTF-8 and escapes without counting quoted brackets as depth", async () => {
    const value = { text: 'café 🐈 " \\ ' + '['.repeat(100) };
    const stream = streamRequest(Array.from(encoder.encode(JSON.stringify(value)), byte => Uint8Array.of(byte)));
    expect(await readBoundedJsonObject(stream.request)).toEqual(value);
  });
  it("rejects an oversized declared body before reading it", async () => {
    const stream = streamRequest([encoder.encode("{}")], { "content-length": String(MCP_JSON_LIMITS.maxBytes + 1) });
    await expect(readBoundedJsonObject(stream.request)).rejects.toMatchObject({ status: 413 });
    expect(stream.reads()).toBe(0);
    expect(stream.cancel).toHaveBeenCalledOnce();
  });
  it("cancels deep input before consuming the rest of the stream", async () => {
    const stream = streamRequest([encoder.encode(tooDeep), encoder.encode("unread tail")]);
    await expect(readBoundedJsonObject(stream.request)).rejects.toMatchObject({ status: 413 });
    expect(stream.reads()).toBe(1);
    expect(stream.cancel).toHaveBeenCalledOnce();
  });
});

describe("authenticated semantic tool HTTP admission", () => {
  const headers = {
    "content-type": "application/json", "cf-worker": "spineworkspace-gateway",
    "x-iw-gateway-auth": "fixture-private-assertion", "x-tenant-id": "tenant-server",
    "x-user-id": "user-server", "x-user-role": "member", "x-oauth-scope": "continuity:read",
  };
  function environment() {
    const downstream = vi.fn(async () => Response.json({ scopes: { org: [], team: [], role: [], personal: [] } }));
    const env = {
      GATEWAY_CONNECTOR_AUTH_SECRET: "fixture-private-assertion", CONTINUITY: { fetch: downstream }, CONTINUITY_MEMORY: { fetch: downstream },
      DB: { prepare: (sql: string) => ({ bind: () => ({ all: async () => ({ results: sql.includes("tenant_users")
        ? [{ user_id: "user-server", tenant_id: "tenant-server", role: "member" }] : [{ id: "workspace-server" }] }) }) }) },
    };
    return { env, downstream };
  }
  it("continues a scoped valid tool call through the actual route", async () => {
    const f = environment();
    const response = await app.request("/v1/continuity-bridge/tools/get_my_continuity", { method: "POST", headers, body: '{"arguments":{}}' }, f.env as any);
    expect(response.status).toBe(200);
    expect(f.downstream).toHaveBeenCalledOnce();
  });
  it.each([tooManyValues, tooDeep, ' '.repeat(MCP_JSON_LIMITS.maxBytes + 1)])("rejects excessive input without calling downstream services", async body => {
    const f = environment();
    const response = await app.request("/v1/continuity-bridge/tools/get_my_continuity", { method: "POST", headers, body }, f.env as any);
    expect(response.status).toBe(413);
    expect(f.downstream).not.toHaveBeenCalled();
  });
  it("preserves the existing write-scope denial", async () => {
    const f = environment();
    const response = await app.request("/v1/continuity-bridge/tools/prepare_action", { method: "POST", headers, body: '{"arguments":{}}' }, f.env as any);
    expect(response.status).toBe(403);
    expect(f.downstream).not.toHaveBeenCalled();
  });
});

describe("authenticated MCP body boundaries", () => {
  const headers = {
    "content-type": "application/json", "cf-worker": "spineworkspace-gateway",
    "x-iw-gateway-auth": "fixture-private-assertion", "x-tenant-id": "tenant-server",
    "x-user-id": "user-server", "x-user-role": "member", "x-oauth-scope": "continuity:read",
    "x-mcp-key": "fixture-memory-key",
  };
  const routes = [
    "/v1/continuity-bridge/active-context", "/v1/continuity-bridge/resolve", "/v1/continuity-bridge/actions",
    "/invoke", "/v1/mcp/save_session_memory", "/v1/mcp/capture_session",
  ];
  function environment() {
    const write = vi.fn(async () => ({ success: true }));
    const downstream = vi.fn(async () => Response.json({ success: true }));
    const env = {
      GATEWAY_CONNECTOR_AUTH_SECRET: "fixture-private-assertion", MCP_CONNECTOR_API_KEY: "fixture-memory-key",
      CONTINUITY: { fetch: downstream }, CONTINUITY_MEMORY: { fetch: downstream }, KNOWLEDGE: { fetch: downstream },
      DB: { prepare: (sql: string) => ({ bind: () => ({ run: write, all: async () => ({ results: sql.includes("tenant_users")
        ? [{ user_id: "user-server", tenant_id: "tenant-server", role: "member" }] : [{ id: "workspace-server" }] }) }) }) },
    };
    return { env, write, downstream };
  }
  it.each(routes)("rejects aggregate complexity on %s before any effect", async route => {
    const f = environment();
    const body = JSON.stringify({ event: { metadata: { relatedReferences: Array(10_001).fill(null) } } });
    const response = await app.request(route, { method: "POST", headers, body }, f.env as any);
    expect(response.status).toBe(413);
    expect((await response.text()).length).toBeLessThan(1000);
    expect(f.write).not.toHaveBeenCalled();
    expect(f.downstream).not.toHaveBeenCalled();
  });
  it.each(routes)("cancels a false-length chunked body on %s before any effect", async route => {
    const f = environment();
    const chunk = encoder.encode(" ".repeat(MCP_JSON_LIMITS.maxBytes / 2));
    const stream = streamRequest([chunk, chunk, chunk, chunk], { ...headers, "content-length": "1" });
    const response = await app.fetch(new Request(`https://mcp.example.test${route}`, stream.request), f.env as any);
    expect(response.status).toBe(413);
    expect(stream.reads()).toBe(3);
    expect(stream.cancel).toHaveBeenCalledOnce();
    expect(f.write).not.toHaveBeenCalled();
    expect(f.downstream).not.toHaveBeenCalled();
  });
  it("caps the existing 50-memory contract before schema validation", async () => {
    const f = environment();
    const { SaveSessionMemorySchema } = await import("./lib/schema");
    const validate = vi.spyOn(SaveSessionMemorySchema, "safeParse");
    const response = await app.request("/v1/mcp/save_session_memory", { method: "POST", headers,
      body: JSON.stringify({ memories: Array(51).fill(null) }) }, f.env as any);
    expect(response.status).toBe(400);
    expect(validate).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
    expect(f.downstream).not.toHaveBeenCalled();
    expect((await response.text()).length).toBeLessThan(1000);
  });
  it("bounds validation summaries and keeps malformed ordinary requests at 400", async () => {
    const f = environment();
    const response = await app.request("/v1/mcp/capture_session", { method: "POST", headers,
      body: JSON.stringify({ messages: Array(100).fill(null) }) }, f.env as any);
    expect(response.status).toBe(400);
    const body: any = await response.json();
    expect(body.details.truncated).toBe(true);
    expect(body.details.issueCount).toBeGreaterThan(20);
    expect(Object.values(body.details.fieldErrors).flat()).toHaveLength(20);
    expect(JSON.stringify(body).length).toBeLessThan(5000);
    expect(f.write).not.toHaveBeenCalled();
    expect(f.downstream).not.toHaveBeenCalled();
  });
  it("does not log caller values in validation failures", async () => {
    const f = environment();
    const secret = "fixture-secret-should-not-be-logged";
    const response = await app.request("/v1/mcp/capture_session", { method: "POST", headers,
      body: JSON.stringify({ messages: [{ role: secret, content: secret }] }) }, f.env as any);
    expect(response.status).toBe(400);
    for (const method of ["log", "info", "warn", "error"] as const) {
      expect(JSON.stringify(vi.mocked(console[method]).mock.calls)).not.toContain(secret);
    }
  });
  it("preserves a valid 50-memory request through the real storage handler", async () => {
    const f = environment();
    const response = await app.request("/v1/mcp/save_session_memory", { method: "POST", headers,
      body: JSON.stringify({ tenant_id: "tenant-server", session_id: "session-fixture", tool_source: "fixture",
        summary: "Fixture summary", memories: Array.from({ length: 50 }, () => ({ memory_type: "fact", text: "Fixture memory" })) }) },
      { ...f.env, KNOWLEDGE: undefined } as any);
    expect(response.status).toBe(200);
    expect(f.write).toHaveBeenCalledTimes(51);
    expect(f.downstream).not.toHaveBeenCalled();
  });
});
