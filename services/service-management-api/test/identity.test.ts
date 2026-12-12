import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/index";
import { resolvePrincipal } from "../src/principal";
import type { Env } from "../src/env";

const issuer = "https://identity.invalid";
const env: Env = {
  ENVIRONMENT: "production", UI_ORIGINS: "https://console.invalid",
  ONE_AUTH_JWKS_URL: issuer + "/jwks", ONE_AUTH_ISSUER: issuer, ONE_AUTH_AUDIENCE: "spine-runtime",
  OPERATOR_TENANT_ID: "tenant-a", OPERATOR_WORKSPACE_ID: "workspace-a",
};
const pair = await generateKeyPair("ES256");
const key = { ...await exportJWK(pair.publicKey), alg: "ES256", kid: "unit-key" };
const scope = "service-management.read";
const claims = {
  sub: "user-1", runtime_profile: "external", profile_verified: true, tenant_id: "tenant-a",
  workspace_id: "workspace-a", scope, iss: issuer, aud: "spine-runtime", exp: Math.floor(Date.now() / 1000) + 90,
};
async function request(custom: Record<string, unknown> = {}, path = "/api/executions", method = "GET") {
  const jwt = await new SignJWT({ ...claims, ...custom }).setProtectedHeader({ alg: "ES256", kid: key.kid }).sign(pair.privateKey);
  return new Request("https://console.invalid" + path, { method, headers: { authorization: "Bearer " + jwt, "content-type": "application/json" } });
}

beforeAll(() => {
  vi.stubGlobal("fetch", async (url: string | URL | Request) => {
    if (String(url) !== env.ONE_AUTH_JWKS_URL) throw new Error("Unexpected network request");
    return Response.json({ keys: [key] });
  });
});
afterAll(() => vi.unstubAllGlobals());

describe("Service Management operator identity", () => {
  it("returns only the caller's tenant and workspace to the read path", async () => {
    const { principal } = await resolvePrincipal(await request(), env);
    expect(principal).toMatchObject({ tenantId: "tenant-a", workspaceId: "workspace-a", subjectId: "user-1", subjectType: "user" });
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => []);
    const app = createApp({ sql: () => ({ query }) });
    const response = await app.request(await request({}, "/api/executions?tenantId=tenant-b"), {}, env);
    expect(response.status).toBe(200);
    expect(query.mock.calls.length).toBeGreaterThan(0);
    for (const [, params] of query.mock.calls) {
      expect(params).toEqual(expect.arrayContaining(["tenant-a", "workspace-a"]));
      expect(params).not.toContain("tenant-b");
    }
  });

  it.each([
    [{ exp: 10 },401], [{ exp: undefined },401], [{ aud: "other" },401], [{ iss: "https://other.invalid" },401],
    [{ scope: "mcp.read mcp.approve" },403], [{ profile_verified: false },403], [{ preview: true },403],
    [{ runtime_profile: "development" },403], [{ workspace_id: "" },403], [{ tenant_id: ["tenant-a"] },403],
  ] as const)("denies invalid identity or missing read permission before storage (%o)", async (overrides, status) => {
    const sql = vi.fn(() => null);
    const app = createApp({ sql });
    const res = await app.request(await request(overrides), {}, env);
    expect(res.status).toBe(status);
    expect(sql).not.toHaveBeenCalled();
    expect(JSON.stringify(await res.json())).not.toContain("Bearer");
  });

  it("keeps infrastructure access, model spending and execution separate from ordinary reads", async () => {
    const app = createApp();
    for (const [path, method] of [["/api/secrets","GET"],["/api/cloudflare/plan","POST"],["/api/cloudflare/execute","POST"],["/api/models/delegate","POST"]]) {
      expect((await app.request(await request({},path,method), {}, env)).status).toBe(403);
    }
  });
  it("requires an explicitly configured operator workspace even for signed infrastructure permissions", async () => {
    const path = "/api/secrets";
    const permission = scope + " service-management.secrets.read";
    const app = createApp();
    const req = await request({ scope:permission },path);
    expect((await app.request(req, {}, {...env,OPERATOR_WORKSPACE_ID:undefined})).status).toBe(403);
    expect((await app.request(await request({scope:permission,tenant_id:"tenant-b"},path), {}, env)).status).toBe(403);
  });
  it("never upgrades an absent or invalid token to a production operator", async () => {
    const app = createApp();
    expect((await app.request("/api/executions",{},env)).status).toBe(401);
    expect((await app.request(await request(),{},{...env,ONE_AUTH_JWKS_URL:undefined})).status).toBe(401);
    expect((await app.request("/api/executions",{ headers: { authorization:"Bearer invalid" } },env)).status).toBe(401);
  });
});

describe("console release evidence", () => {
  it("keeps the unsigned session anonymous and reports a missing identity configuration", async () => {
    const app = createApp({ sql: () => null });
    const missing = { ENVIRONMENT: "production", UI_ORIGINS: env.UI_ORIGINS };
    const res = await app.request("/api/session", {}, missing);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ schemaVersion: "service-management-api.v1", state: "signed_out", canProbe: false });
    const ready = await app.request("/health/ready", {}, missing);
    expect(ready.status).toBe(503);
    expect(await ready.json()).toMatchObject({ checks: { identity: "not_configured", database: "not_configured" } });
    expect(await (await app.request("/health/ready", {}, env)).json()).toMatchObject({ checks: { identity: "configured" } });
  });

  it.each([
    [{}, false],
    [{ scope: scope + " service-management.probe" }, true],
    [{ scope: scope + " service-management.probe", tenant_id: "tenant-b" }, false],
    [{ scope: scope + " service-management.probe", workspace_id: "workspace-b" }, false],
    [{ scope: scope + " service-management.cloudflare.execute" }, false],
  ] as const)("shares the probe decision with the authorization boundary and exposes no identity (%o)", async (custom, canProbe) => {
    const sql = vi.fn(() => null);
    const app = createApp({ sql });
    const res = await app.request(await request(custom, "/api/session"), {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ schemaVersion: "service-management-api.v1", state: "verified", canProbe });
    const access = await resolvePrincipal(await request(custom), env, "probe");
    expect(Boolean(access.principal)).toBe(canProbe);
    expect(sql).not.toHaveBeenCalled();
  });

  it("never downgrades rejected bearer credentials to a successful anonymous response", async () => {
    const app = createApp();
    expect((await app.request(await request({ exp: 1 }, "/api/session"), {}, env)).status).toBe(401);
    expect((await app.request(await request({ scope: "other" }, "/api/session"), {}, env)).status).toBe(403);
    const dev = await app.request("/api/session", {}, { ...env, ENVIRONMENT: "development" });
    expect(await dev.json()).toMatchObject({ state: "development", canProbe: true });
  });
});
