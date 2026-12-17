import { describe, expect, it } from "vitest";
import { apiLabel, createHttpClient } from "../src/data/http";

function api(handler: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    return handler(url, init);
  };
  return { client: createHttpClient("https://api.example/", fetchImpl), calls };
}

describe("HTTP client", () => {
  it("reads declared services from the API", async () => {
    const { client, calls } = api(() => Response.json({ schemaVersion: "service-management.v1", services: [{ id: "platform" }] }));
    const outcome = await client.services();
    expect(outcome).toMatchObject({ ok: true, data: { services: [{ id: "platform" }] } });
    expect(calls[0].url.href).toBe("https://api.example/api/services");
    expect(client.mode).toBe("api");
  });

  it("turns a missing principal into the sign-in gate", async () => {
    const { client } = api(() => Response.json({ schemaVersion: "service-management-api.v1", state: "authorization_required", reason: "sign_in_not_configured" }, { status: 401 }));
    expect(await client.executions()).toEqual({ ok: false, gate: { state: "authorization_required", reason: "sign_in_not_configured" } });
  });

  it("reports an API that does not answer, or blocks the origin, as unavailable", async () => {
    const { client } = api(() => { throw new TypeError("Failed to fetch"); });
    expect(await client.topology()).toEqual({ ok: false, gate: { state: "api_unavailable", reason: "request_failed" } });
  });

  it("reports storage that is not bound, and server errors, as unavailable with the reason", async () => {
    const storage = api(() => Response.json({ state: "storage_not_configured", reason: "hyperdrive_binding_missing" }, { status: 503 }));
    expect(await storage.client.executions()).toEqual({ ok: false, gate: { state: "api_unavailable", reason: "storage_not_configured" } });
    const broken = api(() => new Response("<html>", { status: 502 }));
    expect(await broken.client.runners()).toEqual({ ok: false, gate: { state: "api_unavailable", reason: "http_502" } });
  });

  it("returns a missing run as null and a disabled execute as its own state", async () => {
    const missing = api(() => Response.json({ state: "run_not_found" }, { status: 404 }));
    expect(await missing.client.run("run-1")).toEqual({ ok: true, data: null });
    const disabled = api(() => Response.json({ state: "cloudflare_control_disabled", reason: "off" }, { status: 409 }));
    expect(await disabled.client.executeCloudflare("sha256:x", "Reviewed")).toEqual({ ok: true, data: { state: "cloudflare_control_disabled", reason: "off" } });
  });

  it("posts probes and delegations as JSON, and unwraps runs and secrets", async () => {
    const { client, calls } = api((url) => {
      if (url.pathname === "/api/models/runs") return Response.json({ schemaVersion: "service-management-api.v1", runs: [{ id: "run-1" }] });
      if (url.pathname === "/api/secrets") return Response.json({ schemaVersion: "service-management.secrets.v1", connection: "verified", refs: [] });
      return Response.json({ schemaVersion: "service-management-api.v1", observations: [], configuredCount: 0, probedAt: "now" });
    });
    await client.probe("gateway");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ serviceId: "gateway" });
    expect(await client.runs(5)).toEqual({ ok: true, data: [{ id: "run-1" }] });
    expect(calls[1].url.searchParams.get("limit")).toBe("5");
    expect(await client.secrets()).toMatchObject({ ok: true, data: { connection: "verified" } });
  });
});

describe("API label", () => {
  it("names an absolute API by host and shows a relative one as written, without throwing", () => {
    expect(apiLabel("https://spine-service-management-api.nirmpapri.workers.dev")).toBe("spine-service-management-api.nirmpapri.workers.dev");
    expect(apiLabel("/api")).toBe("/api");
  });
});


describe("One Auth session bridge", () => {
  it("reads a fresh token for each protected request and sends it only in the header", async () => {
    const observed: (string | null)[] = [];
    let token = "fixture-a";
    const client = createHttpClient("https://api.example", async (url, init) => {
      observed.push(new Headers(init?.headers).get("authorization"));
      expect(init?.redirect).toBe("error");
      expect(String(url)+String(init?.body)).not.toContain("fixture");
      return Response.json({ refs: [] });
    }, async () => token);
    await client.executions();
    token = "fixture-b";
    await client.probe("platform");
    expect(observed).toEqual(["Bearer fixture-a", "Bearer fixture-b"]);
  });

  it("keeps a rejected session separate from an API outage", async () => {
    const client = createHttpClient("https://api.example", async () => Response.json({ state:"authorization_required", reason:"insufficient_scope" }, {status:403}), async () => "fixture");
    expect(await client.executions()).toMatchObject({ok:false, gate:{state:"authorization_required",reason:"insufficient_scope"}});
  });

  it("never sends a token to an insecure remote API or after session lookup fails", async () => {
    const observed: string[] = [];
    const transport: typeof fetch = async url => { observed.push(String(url)); return Response.json({}); };
    const insecure = createHttpClient("http://api.invalid",transport,async () => "fixture");
    expect((await insecure.executions()).ok).toBe(false);
    const expired = createHttpClient("https://api.example", transport, async () => {throw Error("session expired")});
    expect(await expired.executions()).toMatchObject({ ok:false, gate:{state:"authorization_required"} });
    expect(observed).toEqual([]);
  });
});

describe("release evidence", () => {
  it("keeps readiness public, preserves a 503 diagnostic and scopes the session request", async () => {
    const client = createHttpClient("https://control.invalid", async (input, init) => {
      const path = new URL(String(input)).pathname;
      const token = new Headers(init?.headers).get("authorization");
      if (path === "/health/ready") {
        expect(token).toBeNull();
        return Response.json({ service: "service-management-api", schemaVersion: "service-management-api.v1", status: "not_ready", checks: { database: "tables_missing", secrets: "verified" } }, { status: 503 });
      }
      expect(path).toBe("/api/session");
      expect(token).toBe("Bearer test-session");
      return Response.json({ schemaVersion: "service-management-api.v1", state: "verified", canProbe: false });
    }, async () => "test-session");
    expect(await client.readiness()).toMatchObject({ ok: true, data: { checks: { database: "tables_missing", identity: "not_reported" } } });
    expect(await client.session()).toMatchObject({ ok: true, data: { state: "verified", canProbe: false } });
  });
  it("fails closed for unknown contracts and inconsistent grants", async () => {
    const { client } = api(() => Response.json({ schemaVersion: "wrong", state: "verified", canProbe: true, status: "ready" }));
    expect((await client.session()).ok).toBe(false);
    expect((await client.readiness()).ok).toBe(false);
    const inconsistent = api(() => Response.json({ schemaVersion: "service-management-api.v1", state: "signed_out", canProbe: true }));
    expect((await inconsistent.client.session()).ok).toBe(false);
  });
  it("reads MCP and infrastructure registries publicly without sending a session token", async () => {
    const seen: { path: string; auth: string | null }[] = [];
    const client = createHttpClient("https://control.invalid", async (input, init) => {
      const path = new URL(String(input)).pathname;
      seen.push({ path, auth: new Headers(init?.headers).get("authorization") });
      if (path === "/api/mcp/registry") {
        return Response.json({ version: "spine-mcp-registry.v1", observation: "declared_only", publicServerKey: "spinenetworkMCP", servers: [], hostPlugins: [] });
      }
      return Response.json({ version: "spine-infra-registries.v1", observation: "declared_only", estate: { services: 48 } });
    }, async () => "test-session");
    expect(await client.mcpRegistry()).toMatchObject({ ok: true, data: { publicServerKey: "spinenetworkMCP", observation: "declared_only" } });
    expect(await client.infraRegistries()).toMatchObject({ ok: true, data: { version: "spine-infra-registries.v1", observation: "declared_only" } });
    expect(seen).toEqual([
      { path: "/api/mcp/registry", auth: null },
      { path: "/api/infra/registries", auth: null },
    ]);
  });
});
