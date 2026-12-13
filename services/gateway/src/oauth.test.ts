import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import gateway from "./index";
import { signJWT, verifyJWT, PUBLIC_JWK } from "./lib/jwt";

function createMockEnv(overrides: Record<string, any> = {}) {
  const store = new Map<string, string>();
  const mockSessions = {
    get: vi.fn(async (key: string) => store.get(key) || null),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    _store: store,
  };

  const activeSessions = overrides.SESSIONS || mockSessions;

  return {
    MCP_CONNECTOR: {
      fetch: vi.fn(async (req: Request) => {
        const url = new URL(req.url);

        // 1. Consent UI page (GET /oauth/authorize)
        if (url.pathname.endsWith("/oauth/authorize") && req.method === "GET") {
          return new Response(
            `<html><body><h1>Authorize MCP Connection</h1><div id="iw-customer-zero">Consent Screen</div></body></html>`,
            {
              status: 200,
              headers: { "Content-Type": "text/html" },
            }
          );
        }

        // 2. Consent confirm (POST /oauth/authorize/confirm)
        if (url.pathname.endsWith("/oauth/authorize/confirm") && req.method === "POST") {
          const cloned = req.clone();
          const formData = await cloned.formData();
          const redirectUri = formData.get("redirect_uri") as string;
          const state = formData.get("state") as string;
          const tenantId = formData.get("tenant_id") as string;
          const scope = formData.get("scope") as string;

          const code = `code_${Math.random().toString(36).substring(2)}`;
          const expiresAt = Date.now() + 600000;

          await activeSessions.put(
            `oauth_code:${code}`,
            JSON.stringify({ tenant_id: tenantId, scope, expires_at: expiresAt })
          );

          const redirectUrl = new URL(redirectUri);
          redirectUrl.searchParams.set("code", code);
          if (state) redirectUrl.searchParams.set("state", state);

          return new Response(null, {
            status: 302,
            headers: { Location: redirectUrl.toString() },
          });
        }

        // 3. Token exchange (POST /oauth/token)
        if (url.pathname.endsWith("/oauth/token") && req.method === "POST") {
          const cloned = req.clone();
          const bodyText = await cloned.text();
          const params = new URLSearchParams(bodyText);
          const code = params.get("code") as string;

          const stored = await activeSessions.get(`oauth_code:${code}`);
          if (!stored) {
            return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
          }

          const { tenant_id, scope } = JSON.parse(stored);

          const accessToken = await signJWT(
            {
              iss: "https://auth.spineworkspace.com",
              aud: "https://mcp.spineworkspace.com",
              sub: "mcp-client",
              tenant_id,
              role: "Member",
              scope,
              exp: Math.floor(Date.now() / 1000) + 3600,
            },
            process.env.OAUTH_PRIVATE_KEY
          );

          return new Response(
            JSON.stringify({
              access_token: accessToken,
              token_type: "Bearer",
              expires_in: 3600,
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          );
        }

        return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
      }),
    },
    CONNECTOR: {
      fetch: vi.fn(async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 })),
    },
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: {
      get: vi.fn(() => Promise.resolve("0")),
      put: vi.fn(() => Promise.resolve()),
    },
    SESSIONS: activeSessions,
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-role-key",
    ALLOWED_ORIGINS: "https://spineworkspace.com",
    OAUTH_PRIVATE_KEY: process.env.OAUTH_PRIVATE_KEY,
    OAUTH_PUBLIC_JWK: JSON.stringify({
      kty: "RSA",
      n: "tHFqV3Q9zlkvFsjTXm0bhlwDoND4OJSbmyahtehe-x_kGgYfzmF9oHFAD7ptrIDQCEcepjccDRvm-LdSZBshsnFyAYFmwbWU9G8nE5iIQ0lsZIRsUnDNDi6mr82GQOPYlRnJ5wHFrMajD5ApsmfrPiZYDAddb7Dv84ptaCKq1oQ4iOJ1UsN4PtMg3CajOjpP7VftU_r5b86OQYUp7gajzcaNAjw09-78QO7XA5GO4zO-BSzpI7dV8LfJMDfnYPc1XzHqd3kqbzoBYp1X97nGXGPwKLlSab1IfXsl3crfmqc1CCd4EGCE4dDFstt3eBErdQfSRRjLeZhA5XwUyYQ3Hw",
      e: "AQAB",
      kid: "iw-oauth-key-1",
      alg: "RS256",
      use: "sig",
    }),
    // The gateway only stamps the cf-worker trust assertion when it is paired
    // with the shared connector auth secret.
    GATEWAY_CONNECTOR_AUTH_SECRET: "test-gateway-connector-secret",
    ...overrides,
  } as any;
}

function createMockCtx(): ExecutionContext {
  return { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;
}

describe("Gateway - OAuth & MCP Resource Server", () => {
  beforeAll(() => {
    process.env.OAUTH_PRIVATE_KEY = JSON.stringify({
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
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // 1. Authorization Server Metadata
  describe("OAuth Authorization Server Metadata", () => {
    it("should return correct OAuth metadata", async () => {
      const env = createMockEnv();
      const req = new Request(
        "https://auth.spineworkspace.com/.well-known/oauth-authorization-server"
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/json");

      const body = (await res.json()) as any;
      expect(body.issuer).toBe("https://auth.spineworkspace.com");
      expect(body.token_endpoint).toBe("https://auth.spineworkspace.com/oauth/token");
      expect(body.jwks_uri).toBe("https://auth.spineworkspace.com/.well-known/jwks.json");
    });

    it("should return JWKS containing the public key", async () => {
      const env = createMockEnv();
      const req = new Request("https://auth.spineworkspace.com/.well-known/jwks.json");

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);

      const body = (await res.json()) as any;
      expect(body.keys).toBeDefined();
      expect(body.keys[0].kid).toBe(PUBLIC_JWK.kid);
      expect(body.keys[0].alg).toBe("RS256");
    });

    it("should expose the same single-node contract on the isolated test host", async () => {
      const env = createMockEnv();
      const req = new Request(
        "https://auth.test.spineworkspace.com/.well-known/oauth-authorization-server"
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.issuer).toBe("https://auth.test.spineworkspace.com");
      expect(body.token_endpoint).toBe("https://auth.test.spineworkspace.com/oauth/token");
    });
  });

  // 2. Authorize Consent UI
  describe("OAuth Consent UI", () => {
    it("should render authorize consent page", async () => {
      const env = createMockEnv();
      const req = new Request(
        "https://auth.spineworkspace.com/oauth/authorize?response_type=code&client_id=test-client&redirect_uri=https://client.com/callback&scope=mcp:tools&state=abc"
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("text/html");

      const html = await res.text();
      expect(html).toContain("Authorize MCP Connection");
      expect(html).toContain("iw-customer-zero");
    });
  });

  // 3. Confirm Consent & Code Generation
  describe("OAuth Consent Confirm", () => {
    it("should generate a code and redirect back", async () => {
      const env = createMockEnv();
      const formData = new FormData();
      formData.append("redirect_uri", "https://client.com/callback");
      formData.append("state", "xyz");
      formData.append("tenant_id", "tenant-test-999");
      formData.append("scope", "mcp:tools mcp:resources");

      const req = new Request("https://auth.spineworkspace.com/oauth/authorize/confirm", {
        method: "POST",
        body: formData,
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(302);

      const location = res.headers.get("Location");
      expect(location).toBeDefined();
      const locUrl = new URL(location!);
      expect(locUrl.searchParams.get("code")).toContain("code_");
      expect(locUrl.searchParams.get("state")).toBe("xyz");

      // Verify code stored in sessions KV
      const code = locUrl.searchParams.get("code")!;
      const stored = await env.SESSIONS.get(`oauth_code:${code}`);
      expect(stored).toBeDefined();
      const codeData = JSON.parse(stored!);
      expect(codeData.tenant_id).toBe("tenant-test-999");
      expect(codeData.scope).toBe("mcp:tools mcp:resources");
    });
  });

  // 4. Token Exchange & JWT Signature
  describe("OAuth Token Exchange", () => {
    it("should exchange code for signed RS256 token", async () => {
      const env = createMockEnv();

      // Seed a code in the session store
      const code = "code_test_123";
      await env.SESSIONS.put(
        `oauth_code:${code}`,
        JSON.stringify({
          tenant_id: "tenant-test-999",
          scope: "mcp:tools",
          expires_at: Date.now() + 600000,
        })
      );

      const req = new Request("https://auth.spineworkspace.com/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=authorization_code&code=${code}&redirect_uri=https://client.com/callback`,
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);

      const body = (await res.json()) as any;
      expect(body.access_token).toBeDefined();
      expect(body.token_type).toBe("Bearer");
      expect(body.expires_in).toBe(3600);

      // Verify token is a valid signed JWT with our expected payload
      const verifyResult = await verifyJWT(
        body.access_token,
        "https://auth.spineworkspace.com",
        "https://mcp.spineworkspace.com",
        JSON.parse(env.OAUTH_PUBLIC_JWK || "{}")
      );
      expect(verifyResult.valid).toBe(true);
      expect(verifyResult.payload?.tenant_id).toBe("tenant-test-999");
      expect(verifyResult.payload?.iss).toBe("https://auth.spineworkspace.com");
      expect(verifyResult.payload?.aud).toBe("https://mcp.spineworkspace.com");
    });
  });

  // 5. Protected Resource Metadata
  describe("MCP Protected Resource Metadata", () => {
    it("should return protected resource metadata", async () => {
      const env = createMockEnv();
      const req = new Request("https://mcp.spineworkspace.com/.well-known/oauth-protected-resource");

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);

      const body = (await res.json()) as any;
      expect(body.resource).toBe("https://mcp.spineworkspace.com");
      expect(body.authorization_servers[0]).toBe("https://auth.spineworkspace.com");
    });
  });

  // 6. Access Controls on Protected Endpoints
  describe("Protected MCP Endpoints Access Control", () => {
    it("should return 401 challenge when token is missing", async () => {
      const env = createMockEnv();
      const req = new Request("https://mcp.spineworkspace.com/tools");

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toBe(
        'Bearer resource_metadata="https://mcp.spineworkspace.com/.well-known/oauth-protected-resource"'
      );
    });

    it("should return 401 challenge when token is invalid", async () => {
      const env = createMockEnv();
      const req = new Request("https://mcp.spineworkspace.com/tools", {
        headers: { Authorization: "Bearer invalid-token-str" },
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toContain("error=");
    });

    it("should forward to connector when token is valid", async () => {
      const env = createMockEnv();

      // Generate a valid signed token
      const token = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://mcp.spineworkspace.com",
          sub: "mcp-client",
          tenant_id: "tenant-test-101",
          role: "Member",
          scope: "mcp:tools",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );

      const req = new Request("https://mcp.spineworkspace.com/tools", {
        headers: { Authorization: `Bearer ${token}` },
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledTimes(1);

      // Verify headers forwarded to connector
      const forwardedReq = env.MCP_CONNECTOR.fetch.mock.calls[0][0] as Request;
      expect(forwardedReq.headers.get("x-tenant-id")).toBe("tenant-test-101");
      expect(forwardedReq.headers.get("x-user-id")).toBe("mcp-client");
      expect(forwardedReq.headers.get("cf-worker")).toBe("spineworkspace-gateway");
      expect(forwardedReq.headers.get("x-iw-gateway-auth")).toBe("test-gateway-connector-secret");
      expect(forwardedReq.headers.get("x-host-adapter")).toBeNull();
    });

    it("should strip untrusted caller x-host-adapter header when token lacks host_adapter on /tools", async () => {
      const env = createMockEnv();

      const token = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://mcp.spineworkspace.com",
          sub: "untrusted-client",
          tenant_id: "tenant-test-101",
          role: "Member",
          scope: "mcp:tools",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );

      const req = new Request("https://mcp.spineworkspace.com/tools", {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-host-adapter": "chatgpt",
        },
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledTimes(1);

      const forwardedReq = env.MCP_CONNECTOR.fetch.mock.calls[0][0] as Request;
      expect(forwardedReq.headers.get("x-tenant-id")).toBe("tenant-test-101");
      expect(forwardedReq.headers.get("x-user-id")).toBe("untrusted-client");
      expect(forwardedReq.headers.get("x-host-adapter")).toBeNull();
    });

    it("should strip untrusted caller x-host-adapter header when token lacks host_adapter on /mcp proxy", async () => {
      const env = createMockEnv();

      const token = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://mcp.spineworkspace.com",
          sub: "untrusted-client-2",
          tenant_id: "tenant-test-102",
          role: "Member",
          scope: "mcp:tools",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );

      const req = new Request("https://gateway.spineworkspace.com/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "x-host-adapter": "chatgpt",
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledTimes(1);

      const forwardedReq = env.MCP_CONNECTOR.fetch.mock.calls[0][0] as Request;
      expect(forwardedReq.headers.get("x-tenant-id")).toBe("tenant-test-102");
      expect(forwardedReq.headers.get("x-user-id")).toBe("untrusted-client-2");
      expect(forwardedReq.headers.get("x-host-adapter")).toBeNull();
    });

    it("should overwrite untrusted caller x-host-adapter with verified JWT claim", async () => {
      const env = createMockEnv();

      const token = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://mcp.spineworkspace.com",
          sub: "devin-client",
          tenant_id: "tenant-test-105",
          role: "Member",
          scope: "mcp:tools",
          host_adapter: "devin",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );

      const req = new Request("https://mcp.spineworkspace.com/tools", {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-host-adapter": "chatgpt",
        },
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledTimes(1);

      const forwardedReq = env.MCP_CONNECTOR.fetch.mock.calls[0][0] as Request;
      expect(forwardedReq.headers.get("x-host-adapter")).toBe("devin");
    });

    it("should forward x-host-adapter to connector when token has host_adapter (chatgpt) on /tools", async () => {
      const env = createMockEnv();

      const token = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://mcp.spineworkspace.com",
          sub: "chatgpt-client",
          tenant_id: "tenant-test-101",
          role: "Member",
          scope: "mcp:tools",
          host_adapter: "chatgpt",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );

      const req = new Request("https://mcp.spineworkspace.com/tools", {
        headers: { Authorization: `Bearer ${token}` },
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledTimes(1);

      const forwardedReq = env.MCP_CONNECTOR.fetch.mock.calls[0][0] as Request;
      expect(forwardedReq.headers.get("x-tenant-id")).toBe("tenant-test-101");
      expect(forwardedReq.headers.get("x-user-id")).toBe("chatgpt-client");
      expect(forwardedReq.headers.get("x-host-adapter")).toBe("chatgpt");
    });

    it("should forward x-host-adapter to connector when token has host_adapter (chatgpt) on /mcp proxy", async () => {
      const env = createMockEnv();

      const token = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://mcp.spineworkspace.com",
          sub: "chatgpt-client-2",
          tenant_id: "tenant-test-102",
          role: "Member",
          scope: "mcp:tools",
          host_adapter: "chatgpt",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );

      const req = new Request("https://gateway.spineworkspace.com/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      expect(env.MCP_CONNECTOR.fetch).toHaveBeenCalledTimes(1);

      const forwardedReq = env.MCP_CONNECTOR.fetch.mock.calls[0][0] as Request;
      expect(forwardedReq.headers.get("x-tenant-id")).toBe("tenant-test-102");
      expect(forwardedReq.headers.get("x-user-id")).toBe("chatgpt-client-2");
      expect(forwardedReq.headers.get("x-host-adapter")).toBe("chatgpt");
    });
  });
});
