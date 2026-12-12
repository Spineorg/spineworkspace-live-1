import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import gateway from "./index";
// The live spineworkspace-mcp-connector Worker. Canonical names it src/index; here src/index is the Node app.
import connector from "../../mcp-connector/src/worker";
import { signJWT } from "./lib/jwt";

afterEach(() => vi.unstubAllGlobals());

const context = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;
const deployment = (test = false) => {
  const suffix = test ? "test.spineworkspace.com" : "spineworkspace.com";
  return {
    ENVIRONMENT: test ? "test" : "prod",
    OAUTH_ISSUER: `https://auth.${suffix}`,
    OAUTH_RESOURCE: `https://mcp.${suffix}`,
    MCP_EXTERNAL_OAUTH_ENABLED: "true",
    MCP_OAUTH_REQUIRED: "true",
    GATEWAY_CONNECTOR_AUTH_SECRET: "routing-test-only",
    ALLOWED_ORIGINS: "https://spineworkspace.com",
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
    MCP_CONNECTOR: { fetch: vi.fn(async () => Response.json({ forwarded: true })) },
  } as any;
};

let privateKey: string;
let publicKey: string;
beforeAll(async () => {
  const keys = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  privateKey = JSON.stringify(await crypto.subtle.exportKey("jwk", keys.privateKey));
  publicKey = JSON.stringify(await crypto.subtle.exportKey("jwk", keys.publicKey));
});

describe("Canonical MCP discovery and deployment isolation", () => {
  it.each([false, true])("advertises the same resource and issuer from both descriptors (TEST=%s)", async (test) => {
    const env = deployment(test);
    const host = new URL(env.OAUTH_RESOURCE).hostname.replace(/^mcp\./, "gateway.");
    const gatewayDescriptor = await gateway.fetch(new Request(`https://${host}/connectors/chatgpt`), env, context);
    const connectorDescriptor = await connector.request(`${env.OAUTH_RESOURCE}/connectors/chatgpt`, {}, env);
    expect(gatewayDescriptor.status).toBe(200);
    expect(connectorDescriptor.status).toBe(200);
    for (const response of [gatewayDescriptor, connectorDescriptor]) {
      const body = await response.json() as any;
      expect(body.mcp_url).toBe(`${env.OAUTH_RESOURCE}/mcp`);
      expect(body.custom_connector.server_url).toBe(`${env.OAUTH_RESOURCE}/mcp`);
      expect(body.marketplace.direct_mcp_url).toBe(`${env.OAUTH_RESOURCE}/mcp`);
      expect(body.authorization_server).toBe(env.OAUTH_ISSUER);
    }
  });

  it.each([false, true])("follows resource discovery to the single authorization server (TEST=%s)", async (test) => {
    const env = deployment(test);
    const gatewayOrigin = env.OAUTH_RESOURCE.replace("mcp.", "gateway.");
    for (const [origin, fetcher] of [
      [gatewayOrigin, (request: Request) => gateway.fetch(request, env, context)],
      [env.OAUTH_RESOURCE, (request: Request) => connector.request(request, {}, env)],
    ] as const) {
      const response = await fetcher(new Request(`${origin}/.well-known/oauth-protected-resource`));
      expect(response.status).toBe(200);
      const body = await response.json() as any;
      expect(body.resource).toBe(env.OAUTH_RESOURCE);
      expect(body.authorization_servers).toEqual([env.OAUTH_ISSUER]);
      expect(body.scopes_supported).toContain("continuity:observe");
      const metadata = await gateway.fetch(new Request(`${body.authorization_servers[0]}/.well-known/oauth-authorization-server`), env, context);
      expect(metadata.status).toBe(200);
      expect(await metadata.json()).toMatchObject({ issuer: env.OAUTH_ISSUER, authorization_endpoint: `${env.OAUTH_ISSUER}/oauth/authorize`, token_endpoint: `${env.OAUTH_ISSUER}/oauth/token`, registration_endpoint: `${env.OAUTH_ISSUER}/oauth/register` });
    }
    const gatewayMetadata = await gateway.fetch(new Request(`${gatewayOrigin}/.well-known/oauth-authorization-server`), env, context);
    expect(await gatewayMetadata.json()).toMatchObject({ issuer: env.OAUTH_ISSUER });
    const forbiddenIssuer = await connector.request(`${env.OAUTH_RESOURCE}/.well-known/oauth-authorization-server`, {}, env);
    expect(forbiddenIssuer.status).toBe(404);
  });

  it.each([false, true])("advertises S256 consistently with the real OAuth handler (TEST=%s)", async (test) => {
    const env = deployment(test);
    const privateMetadata = await connector.request(`${env.OAUTH_ISSUER}/.well-known/oauth-authorization-server`, {}, env);
    expect(privateMetadata.status).toBe(200);
    const canonical = await privateMetadata.json() as any;
    expect(canonical.code_challenge_methods_supported).toEqual(["S256"]);

    // Host clients discover the Gateway, not the private implementation. Both
    // discovery aliases must advertise the PKCE method the token flow enforces.
    for (const path of ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
      const response = await gateway.fetch(new Request(`${env.OAUTH_ISSUER}${path}`), env, context);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        issuer: canonical.issuer,
        code_challenge_methods_supported: canonical.code_challenge_methods_supported,
        grant_types_supported: canonical.grant_types_supported,
        token_endpoint_auth_methods_supported: canonical.token_endpoint_auth_methods_supported,
        scopes_supported: canonical.scopes_supported,
      });
    }
  });

  const forgedForwardingHeaders: Record<string, string>[] = [
    { "x-forwarded-by": "spineworkspace-gateway" },
    { "cf-worker": "spineworkspace-gateway" },
    { "cf-worker": "spineworkspace-gateway", "x-iw-gateway-auth": "wrong" },
  ];
  it.each(forgedForwardingHeaders)("does not expose authorization routes on MCP using forged forwarding labels %j", async (headers) => {
    for (const path of ["/.well-known/oauth-authorization-server", "/oauth/token"]) {
      const response = await connector.request(`https://mcp.spineworkspace.com${path}`, {
        method: path === "/oauth/token" ? "POST" : "GET", headers,
      }, deployment());
      expect(response.status).toBe(404);
    }
  });

  it("preserves the Gateway's asserted private OAuth path to the real connector", async () => {
    const env = { ...deployment(true), MCP_EXTERNAL_OAUTH_ENABLED: "false" };
    env.MCP_CONNECTOR = { fetch: vi.fn((request: Request) => connector.request(request, {}, env)) };
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/oauth/authorize", {
      headers: { "cf-worker": "attacker", "x-iw-gateway-auth": "attacker", "x-forwarded-by": "attacker" },
    }), env, context);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "private_alpha_only" });
    expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledOnce();
    const forwarded = env.MCP_CONNECTOR.fetch.mock.calls[0][0];
    expect(forwarded.headers.get("cf-worker")).toBe("spineworkspace-gateway");
    expect(forwarded.headers.get("x-iw-gateway-auth")).toBe(env.GATEWAY_CONNECTOR_AUTH_SECRET);
  });

  it("uses only TEST defaults on the known TEST host without env aliases", async () => {
    const env = deployment(true);
    delete env.OAUTH_ISSUER;
    delete env.OAUTH_RESOURCE;
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/connectors/chatgpt"), env, context);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mcp_url: "https://mcp.test.spineworkspace.com/mcp", authorization_server: "https://auth.test.spineworkspace.com" });
  });

  it("requires explicit valid origins on unknown hosts and rejects cross-environment configuration", async () => {
    for (const overrides of [
      { OAUTH_ISSUER: undefined, OAUTH_RESOURCE: undefined },
      { OAUTH_ISSUER: "https://auth.example.com?token=1", OAUTH_RESOURCE: "https://mcp.example.com" },
      { OAUTH_ISSUER: "https://auth.example.com", OAUTH_RESOURCE: "https://mcp.example.com/mcp" },
    ]) {
      const env = { ...deployment(), ...overrides };
      const response = await gateway.fetch(new Request("https://preview.example.com/connectors/chatgpt"), env, context);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "oauth_configuration_unavailable" });
    }
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/connectors/chatgpt"), deployment(false), context);
    expect(response.status).toBe(503);
    const explicit = await gateway.fetch(new Request("https://preview.example.com/connectors/chatgpt"), deployment(true), context);
    expect(explicit.status).toBe(200);
    expect(await explicit.json()).toMatchObject({ mcp_url: "https://mcp.test.spineworkspace.com/mcp" });
  });

  it("challenges the legacy TEST proxy with canonical resource metadata", async () => {
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/mcp"), deployment(true), context);
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toBe('Bearer resource_metadata="https://mcp.test.spineworkspace.com/.well-known/oauth-protected-resource"');
  });

  it("verifies signed TEST issuer and audience without admitting production tokens", async () => {
    const env = { ...deployment(true), OAUTH_PUBLIC_JWK: publicKey };
    for (const test of [true, false]) {
      const tokenEnv = deployment(test);
      const token = await signJWT({ iss: tokenEnv.OAUTH_ISSUER, aud: tokenEnv.OAUTH_RESOURCE, sub: "user-routing-test", tenant_id: "tenant-routing-test", role: "Member", scope: "continuity:read", exp: Math.floor(Date.now() / 1000) + 60 }, privateKey);
      const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/mcp", { headers: { Authorization: `Bearer ${token}` } }), env, context);
      expect(response.status).toBe(test ? 200 : 401);
    }
    expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("keeps application JWT entry on its own API without admitting it to MCP (TEST=%s)", async (test) => {
    const env = { ...deployment(test), OAUTH_PUBLIC_JWK: publicKey };
    const appAudience = env.OAUTH_RESOURCE.replace("://mcp.", "://app.");
    const token = await signJWT({ iss: env.OAUTH_ISSUER, aud: appAudience, sub: "app-user", tenant_id: "app-tenant", role: "Member", scope: "mcp:tools", exp: Math.floor(Date.now() / 1000) + 60 }, privateKey);
    const gatewayOrigin = env.OAUTH_RESOURCE.replace("://mcp.", "://gateway.");
    const headers = { Authorization: `Bearer ${token}`, "x-tenant-id": "forged-tenant", "x-user-id": "forged-user" };
    const response = await gateway.fetch(new Request(`${gatewayOrigin}/api/v1/spine-network/resolve`, { method: "POST", headers, body: JSON.stringify({ event: {} }) }), env, context);
    expect(response.status).toBe(200);
    expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledOnce();
    const forwarded = env.MCP_CONNECTOR.fetch.mock.calls[0][0] as Request;
    expect(forwarded.headers.get("x-tenant-id")).toBe("app-tenant");
    expect(forwarded.headers.get("x-user-id")).toBe("app-user");
    expect(forwarded.headers.get("x-oauth-scope")).toBe("mcp:tools");
    for (const path of ["/mcp", "/tools", "/sessions", "/v1/spine-network/resolve"]) {
      const denied = await gateway.fetch(new Request(`${gatewayOrigin}${path}`, { headers }), env, context);
      expect(denied.status).toBe(401);
    }
    expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledOnce();
  });

  it("rejects a production application audience on the TEST continuity API", async () => {
    const env = { ...deployment(true), OAUTH_PUBLIC_JWK: publicKey };
    const token = await signJWT({ iss: "https://auth.spineworkspace.com", aud: "https://app.spineworkspace.com", sub: "app-user", tenant_id: "app-tenant", role: "Member", scope: "mcp:tools", exp: Math.floor(Date.now() / 1000) + 60 }, privateKey);
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/spine-network/resolve", { method: "POST", headers: { Authorization: `Bearer ${token}` } }), env, context);
    expect(response.status).toBe(401);
    expect(env.MCP_CONNECTOR.fetch).not.toHaveBeenCalled();
  });

  it("uses explicitly configured application issuer and audience only on the application API", async () => {
    const env = { ...deployment(true), OAUTH_PUBLIC_JWK: publicKey, AUTH_ISSUER: "https://identity.example.test", AUTH_AUDIENCE: "https://work.example.test" };
    const token = await signJWT({ iss: env.AUTH_ISSUER, aud: env.AUTH_AUDIENCE, sub: "app-user", tenant_id: "app-tenant", role: "Member", scope: "full", exp: Math.floor(Date.now() / 1000) + 60 }, privateKey);
    const headers = { Authorization: `Bearer ${token}` };
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/spine-network/resolve", { method: "POST", headers }), env, context);
    expect(response.status).toBe(200);
    const denied = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/mcp", { headers }), env, context);
    expect(denied.status).toBe(401);
    expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledOnce();
  });

  it.each(["gateway", "mcp"])("rejects missing or mismatched native MCP claims on %s transport", async (host) => {
    const env = { ...deployment(true), OAUTH_PUBLIC_JWK: publicKey };
    const valid = { iss: env.OAUTH_ISSUER, aud: env.OAUTH_RESOURCE, sub: "native-user", tenant_id: "native-tenant", role: "Member", scope: "continuity:read", exp: Math.floor(Date.now() / 1000) + 60 };
    for (const override of [
      { iss: undefined }, { aud: undefined }, { exp: undefined },
      { iss: "https://malicious.example/spineworkspace" },
      { aud: "https://mcp.spineworkspace.com" },
      { iss: "https://auth.spineworkspace.com" },
    ]) {
      const token = await signJWT({ ...valid, ...override } as any, privateKey);
      const response = await gateway.fetch(new Request(`https://${host}.test.spineworkspace.com/mcp`, { headers: { Authorization: `Bearer ${token}` } }), env, context);
      expect(response.status).toBe(401);
    }
    expect(env.MCP_CONNECTOR.fetch).not.toHaveBeenCalled();
  });

  it("rejects Descope sessions on the MCP transport without fetching Descope JWKS", async () => {
    const project = "routing-trusted-project";
    const env = { ...deployment(true), DESCOPE_PROJECT_ID: project, OAUTH_PUBLIC_JWK: publicKey, OAUTH_HS256_SECRET: "synthetic-routing-hmac-secret" };
    const jwks = vi.fn(async () => Response.json({ keys: [] }));
    vi.stubGlobal("fetch", jwks);
    const claims = { iss: `https://api.descope.com/v1/apps/${project}`, aud: project, sub: "descope-user", tenant_id: "descope-tenant", role: "Member", scope: "continuity:read", exp: Math.floor(Date.now() / 1000) + 60 };
    for (const rs256 of [true, false]) {
      const token = await signJWT(claims, rs256 ? privateKey : undefined, env.OAUTH_HS256_SECRET);
      const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/mcp", { headers: { Authorization: `Bearer ${token}` } }), env, context);
      expect(response.status).toBe(401);
    }
    expect(jwks).not.toHaveBeenCalled();
    expect(env.MCP_CONNECTOR.fetch).not.toHaveBeenCalled();
  });

  it("routes the workbench MCP API with the signed app session and keeps the public MCP audience closed", async () => {
    const env = { ...deployment(true), OAUTH_PUBLIC_JWK: publicKey };
    const appAudience = env.OAUTH_RESOURCE.replace("://mcp.", "://app.");
    const token = await signJWT({
      iss: env.OAUTH_ISSUER,
      aud: appAudience,
      sub: "app-user",
      tenant_id: "app-tenant",
      role: "Member",
      scope: "continuity:read",
      exp: Math.floor(Date.now() / 1000) + 60,
    }, privateKey);
    const headers = {
      Authorization: `Bearer ${token}`,
      "x-tenant-id": "forged-tenant",
      "x-user-id": "forged-user",
      "content-type": "application/json",
    };
    env.MCP_CONNECTOR.fetch = vi.fn(async () => Response.json({ ok: true }));
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }), env, context);
    expect(response.status).toBe(200);
    const forwarded = env.MCP_CONNECTOR.fetch.mock.calls[0][0] as Request;
    expect(new URL(forwarded.url).pathname).toBe("/mcp");
    expect(forwarded.headers.get("x-tenant-id")).toBe("app-tenant");
    expect(forwarded.headers.get("x-user-id")).toBe("app-user");
    const denied = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/mcp", {
      method: "POST",
      headers,
      body: "{}",
    }), env, context);
    expect(denied.status).toBe(401);
  });

  it("requires a bearer on the workbench SSE transport and advertises the gateway message path", async () => {
    const env = { ...deployment(true), OAUTH_PUBLIC_JWK: publicKey };
    const open = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/mcp/sse"), env, context);
    expect(open.status).toBe(401);
    expect(env.MCP_CONNECTOR.fetch).not.toHaveBeenCalled();
    const token = await signJWT({
      iss: env.OAUTH_ISSUER,
      aud: env.OAUTH_RESOURCE,
      sub: "native-user",
      tenant_id: "native-tenant",
      role: "Member",
      scope: "continuity:read",
      exp: Math.floor(Date.now() / 1000) + 60,
    }, privateKey);
    env.MCP_CONNECTOR.fetch = vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      if (path === "/sse/message") return Response.json({ forwarded: path });
      return new Response("event: endpoint\ndata: https://gateway.test.spineworkspace.com/sse/message?sessionId=abc\n\n", {
        headers: { "content-type": "text/event-stream" },
      });
    });
    const sse = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/mcp/sse", {
      headers: { Authorization: `Bearer ${token}` },
    }), env, context);
    expect(sse.status).toBe(200);
    expect(await sse.text()).toContain("https://gateway.test.spineworkspace.com/api/v1/mcp/sse/message?sessionId=abc");
    const legacy = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/mcp/sse", {
      headers: { Authorization: `Bearer ${token}` },
    }), env, context);
    expect(await legacy.text()).toContain("https://gateway.test.spineworkspace.com/mcp/sse/message?sessionId=abc");
    const message = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/mcp/sse/message?sessionId=abc", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    }), env, context);
    expect(message.status).toBe(200);
    const paths = env.MCP_CONNECTOR.fetch.mock.calls.map((call: unknown[]) => new URL((call[0] as Request).url).pathname);
    expect(paths).toEqual(["/sse", "/sse", "/sse/message"]);
  });

  it("does not treat mcp inventory as the workbench MCP transport", async () => {
    const env = { ...deployment(true), OAUTH_PUBLIC_JWK: publicKey };
    env.MCP_CONNECTOR.fetch = vi.fn(async () => Response.json({ unexpected: true }));
    const response = await gateway.fetch(new Request("https://gateway.test.spineworkspace.com/api/v1/mcp-inventory"), env, context);
    const forwardedPaths = env.MCP_CONNECTOR.fetch.mock.calls.map((call: unknown[]) => new URL((call[0] as Request).url).pathname);
    expect(forwardedPaths.some((path: string) => path === "/mcp" || path === "/sse" || path === "/sse/message")).toBe(false);
    expect([401, 403, 409, 503]).toContain(response.status);
  });

  it("routes every published marketplace discovery URL to the real authorization server handler", async () => {
    const listing = (name: string) => JSON.parse(readFileSync(new NodeURL(`../../../config/marketplace/${name}.json`, import.meta.url), "utf8"));
    const chatgpt = listing("chatgpt");
    const claude = listing("claude");
    const perplexity = listing("perplexity");
    const urls = [chatgpt.auth.oauth_discovery, claude.servers[0].authentication.authorization_server, perplexity.connector.authentication.authorization_server];
    for (const url of urls) {
      expect(url).toBe("https://auth.spineworkspace.com/.well-known/oauth-authorization-server");
      const response = await gateway.fetch(new Request(url), deployment(), context);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ issuer: "https://auth.spineworkspace.com" });
    }
  });
});
