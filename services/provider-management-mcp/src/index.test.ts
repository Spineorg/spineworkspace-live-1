import { describe, expect, it } from "vitest";
import { buildApp } from "./index";

describe("provider-management-mcp", () => {
  it("reports healthy status on GET /health", async () => {
    const app = buildApp({});
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("lists internal provider management tools over POST /mcp tools/list", async () => {
    const app = buildApp({});
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "tools/list" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tools: Array<{ name: string }> };
    const names = body.tools.map((t) => t.name);
    expect(names).toContain("providers.list");
    expect(names).toContain("providers.health");
    expect(names).toContain("apps.list");
    expect(names).toContain("connections.list");
    expect(names).toContain("oauth.start");
    expect(names).toContain("schemas.list");
  });

  it("returns empty resources list and 404 for unknown MCP methods", async () => {
    const app = buildApp({});
    const resourcesRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "resources/list" }),
    });
    expect(resourcesRes.status).toBe(200);
    expect(await resourcesRes.json()).toEqual({ resources: [] });

    const unknownRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "unknown/method" }),
    });
    expect(unknownRes.status).toBe(404);
  });

  it("rejects unknown tools and unconfigured providers fail-closed", async () => {
    const app = buildApp({});
    const unknownTool = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        method: "tools/call",
        params: { name: "nonexistent.tool", arguments: {} },
      }),
    });
    expect(unknownTool.status).toBe(400);

    const missingProvider = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        method: "tools/call",
        params: { name: "apps.list", arguments: { provider_id: "unconfigured-provider" } },
      }),
    });
    expect(missingProvider.status).toBe(400);
  });

  it("validates capability presence and unknown capabilities on POST /invoke", async () => {
    const app = buildApp({});
    const missingCap = await app.request("/invoke", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ args: {} }),
    });
    expect(missingCap.status).toBe(400);

    const unknownCap = await app.request("/invoke", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "unknown.capability", args: {} }),
    });
    expect(unknownCap.status).toBe(400);
  });
});
