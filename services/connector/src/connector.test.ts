/**
 * SpineWorkspace Connector (Consolidated Router) - Test Suite
 *
 * Tests for health check and route dispatching to the LOADER, MCP, and
 * STORE service bindings. The connector is Wave-1 decoupled: it never
 * imports sibling worker source in-process, so routing is asserted only
 * through the env service bindings.
 */

import { vi, describe, it, expect, afterEach } from "vitest";

import connector from "./index";

const ctx: ExecutionContext = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;

function createEnv() {
  return {
    LOADER: { fetch: vi.fn(() => new Response("loader ok")) },
    MCP: { fetch: vi.fn(() => new Response("mcp ok")) },
    STORE: { fetch: vi.fn(() => new Response("store ok")) },
  } as any;
}

afterEach(() => vi.restoreAllMocks());

// ======================================================================// TESTS
// ======================================================================
describe("Connector (Consolidated Router)", () => {
  it("should return health check with all 3 components", async () => {
    const req = new Request("http://connector/health");
    const res = await connector.fetch(req, createEnv(), ctx);
    const body = (await res.json()) as any;

    expect(res.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.service).toBe("connector");
    expect(body.components).toEqual(["loader", "mcp-connector", "store"]);
    expect(body.capabilities.file_storage).toBe("configured");
  });

  it.each(["/", "/health", "/api/v1/connector"])(
    "reports unavailable optional storage at %s without probing other services",
    async (path) => {
      const env = createEnv();
      delete env.STORE;
      const res = await connector.fetch(new Request(`http://connector${path}`), env, ctx);
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body).toMatchObject({
        status: "degraded",
        service: "connector",
        components: ["loader", "mcp-connector"],
        capabilities: { file_storage: "unavailable" },
      });
      expect(env.LOADER.fetch).not.toHaveBeenCalled();
      expect(env.MCP.fetch).not.toHaveBeenCalled();
    }
  );

  it("does not claim components are configured when all service bindings are absent", async () => {
    const res = await connector.fetch(new Request("http://connector/health"), {} as any, ctx);
    expect(await res.json()).toMatchObject({
      status: "degraded",
      components: [],
      capabilities: { file_storage: "unavailable" },
    });
  });

  it.each([
    ["GET", "/files"],
    ["GET", "/files/file-a"],
    ["DELETE", "/files/file-a"],
    ["POST", "/upload"],
    ["POST", "/upload/file.pdf"],
  ])("fails closed for %s %s when Store is absent", async (method, path) => {
    const env = createEnv();
    delete env.STORE;
    env.KNOWLEDGE = { fetch: vi.fn() };
    env.FILES = { put: vi.fn() };
    env.PIPELINE_QUEUE = { send: vi.fn() };
    env.KNOWLEDGE_QUEUE = { send: vi.fn() };
    const network = vi.spyOn(globalThis, "fetch");
    const request = new Request(`http://connector${path}`, {
      method,
      ...(method === "POST" ? { body: "file bytes" } : {}),
    });
    const res = await connector.fetch(request, env, ctx);

    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({
      error: "File storage is unavailable",
      code: "STORE_UNAVAILABLE",
    });
    expect(request.bodyUsed).toBe(false);
    expect(env.LOADER.fetch).not.toHaveBeenCalled();
    expect(env.MCP.fetch).not.toHaveBeenCalled();
    expect(env.KNOWLEDGE.fetch).not.toHaveBeenCalled();
    expect(env.FILES.put).not.toHaveBeenCalled();
    expect(env.PIPELINE_QUEUE.send).not.toHaveBeenCalled();
    expect(env.KNOWLEDGE_QUEUE.send).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it.each([
    ["/api/v1/loader/status", "LOADER", "loader ok", "/internal/status"],
    ["/api/v1/connector/tools/list", "MCP", "mcp ok", "/tools/list"],
  ])("keeps %s usable without optional Store", async (path, binding, expected, forwardedPath) => {
    const env = createEnv();
    delete env.STORE;
    const request = new Request(`http://connector${path}`, {
      headers: { authorization: "Bearer synthetic-test-session", "x-tenant-id": "tenant-a" },
    });
    const res = await connector.fetch(request, env, ctx);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(expected);
    expect(env[binding].fetch).toHaveBeenCalledOnce();
    const forwarded = env[binding].fetch.mock.calls[0][0] as Request;
    expect(new URL(forwarded.url).pathname).toBe(forwardedPath);
    expect(forwarded.headers.get("authorization")).toBe("Bearer synthetic-test-session");
    expect(forwarded.headers.get("x-tenant-id")).toBe("tenant-a");
    expect(env[binding === "LOADER" ? "MCP" : "LOADER"].fetch).not.toHaveBeenCalled();
  });

  it("should route /mcp/* to the MCP service binding", async () => {
    const env = createEnv();
    const req = new Request("http://connector/mcp/tools");
    await connector.fetch(req, env, ctx);
    expect(env.MCP.fetch).toHaveBeenCalled();
  });

  it("should route /tools/* to the MCP service binding", async () => {
    const env = createEnv();
    const req = new Request("http://connector/tools/list");
    await connector.fetch(req, env, ctx);
    expect(env.MCP.fetch).toHaveBeenCalled();
  });

  it("should route /files/* to the STORE service binding", async () => {
    const env = createEnv();
    const req = new Request("http://connector/files/abc-123");
    await connector.fetch(req, env, ctx);
    expect(env.STORE.fetch).toHaveBeenCalled();
  });

  it("should route /upload/* to the STORE service binding", async () => {
    const env = createEnv();
    const req = new Request("http://connector/upload/file.pdf");
    await connector.fetch(req, env, ctx);
    expect(env.STORE.fetch).toHaveBeenCalled();
  });

  it("should route unknown paths to the LOADER service binding (default)", async () => {
    const env = createEnv();
    const req = new Request("http://connector/webhooks/hubspot");
    await connector.fetch(req, env, ctx);
    expect(env.LOADER.fetch).toHaveBeenCalled();
  });
});
