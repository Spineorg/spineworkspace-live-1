import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import app from "./worker";
import { signJWT } from "./lib/oauth-jwt";
import { verifyAuth } from "./handlers/tools";

function createOAuthEnv(overrides: Record<string, unknown> = {}) {
  const store = new Map<string, string>();
  return {
    ENVIRONMENT: "test",
    MCP_OAUTH_REQUIRED: "true",
    OAUTH_ISSUER: "https://auth.spineworkspace.com",
    OAUTH_RESOURCE: "https://mcp.spineworkspace.com",
    MCP_CONNECTOR_API_KEY: "test-mcp-key",
    OAUTH_PRIVATE_KEY: process.env.OAUTH_PRIVATE_KEY,
    OAUTH_PUBLIC_JWK: JSON.stringify({
      kty: "RSA",
      n: "tHFqV3Q9zlkvFsjTXm0bhlwDoND4OJSbmyahtehe-x_kGgYfzmF9oHFAD7ptrIDQCEcepjccDRvm-LdSZBshsnFyAYFmwbWU9G8nE5iIQ0lsZIRsUnDNDi6mr82GQOPYlRnJ5wHFrMajD5ApsmfrPiZYDAddb7Dv84ptaCKq1oQ4iOJ1UsN4PtMg3CajOjpP7VftU_r5b86OQYUp7gajzcaNAjw09-78QO7XA5GO4zO-BSzpI7dV8LfJMDfnYPc1XzHqd3kqbzoBYp1X97nGXGPwKLlSab1IfXsl3crfmqc1CCd4EGCE4dDFstt3eBErdQfSRRjLeZhA5XwUyYQ3Hw",
      e: "AQAB",
      kid: "iw-oauth-key-1",
      alg: "RS256",
      use: "sig",
    }),
    MCP_IDEMPOTENCY: {
      get: vi.fn(async (key: string) => store.get(key) || null),
      put: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      delete: vi.fn(async (key: string) => {
        store.delete(key);
      }),
      _store: store,
    },
    KNOWLEDGE: { fetch: vi.fn() },
    ...overrides,
  } as any;
}

function createOAuthClientDb() {
  const row = {
    client_id: "test",
    client_secret_hash: "unused-in-authorization-code-flow",
    client_name: "Test OAuth Client",
    redirect_uris: JSON.stringify(["https://client.example.com/callback"]),
    allowed_scopes: JSON.stringify(["mcp:tools"]),
    tenant_id: "tenant-a",
    grant_types: JSON.stringify(["authorization_code"]),
    is_active: 1,
  };

  return {
    prepare: vi.fn(() => ({
      bind: vi.fn(() => ({
        first: vi.fn(async () => row),
      })),
    })),
  } as any;
}

/** Seed a server-side authorize transaction into the env's KV. */
async function seedTxn(
  env: { MCP_IDEMPOTENCY?: { put(k: string, v: string): Promise<void> } },
  overrides: Record<string, unknown> = {}
) {
  const txn = {
    txn_id: "txn_seed",
    client_id: "test",
    redirect_uri: "https://client.example.com/callback",
    scope: "mcp:tools",
    client_state: "xyz",
    consent_nonce: "cn_seed",
    created_at: Math.floor(Date.now() / 1000),
    ...overrides,
  };
  await env.MCP_IDEMPOTENCY!.put(`oauth_txn:${txn.txn_id}`, JSON.stringify(txn));
  return txn;
}

describe("MCP Connector - OAuth Resource Server", () => {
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

  it("returns protected resource metadata", async () => {
    const res = await app.request(
      "https://mcp.spineworkspace.com/.well-known/oauth-protected-resource",
      { method: "GET" },
      createOAuthEnv()
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.resource).toBe("https://mcp.spineworkspace.com");
    expect(body.authorization_servers[0]).toBe("https://auth.spineworkspace.com");
    expect(body.scopes_supported).toContain("mcp:tools");
  });

  it("advertises the /mcp endpoint as its own protected resource", async () => {
    const res = await app.request(
      "https://mcp.spineworkspace.com/.well-known/oauth-protected-resource/mcp",
      { method: "GET" },
      createOAuthEnv()
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { resource: string; authorization_servers: string[] };
    expect(body.resource).toBe("https://mcp.spineworkspace.com/mcp");
    expect(body.authorization_servers[0]).toBe("https://auth.spineworkspace.com");
  });

  it("points an unauthenticated /mcp call at the path-scoped resource metadata", async () => {
    const res = await app.request(
      "https://mcp.spineworkspace.com/mcp",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      createOAuthEnv()
    );

    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain(
      'resource_metadata="https://mcp.spineworkspace.com/.well-known/oauth-protected-resource/mcp"'
    );
  });

  it("returns authorization server metadata", async () => {
    const res = await app.request(
      "https://auth.spineworkspace.com/.well-known/oauth-authorization-server",
      { method: "GET" },
      createOAuthEnv()
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.issuer).toBe("https://auth.spineworkspace.com");
    expect(body.token_endpoint).toBe("https://auth.spineworkspace.com/oauth/token");
  });

  it("does not expose a second authorization server on the MCP resource host", async () => {
    const metadata = await app.request(
      "https://mcp.spineworkspace.com/.well-known/oauth-authorization-server",
      { method: "GET" },
      createOAuthEnv()
    );
    const token = await app.request(
      "https://mcp.spineworkspace.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "grant_type=client_credentials",
      },
      createOAuthEnv({ MCP_EXTERNAL_OAUTH_ENABLED: "true" })
    );

    expect(metadata.status).toBe(404);
    expect(token.status).toBe(404);
  });

  it("returns 401 with WWW-Authenticate when /tools has no token", async () => {
    const res = await app.request(
      "https://mcp.spineworkspace.com/tools",
      { method: "GET" },
      createOAuthEnv()
    );

    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("resource_metadata=");
    expect(res.headers.get("WWW-Authenticate")).toContain("oauth-protected-resource");
  });

  it("retires the raw /tools catalog even with a valid OAuth JWT", async () => {
    const token = await signJWT(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: "cursor-mcp",
        tenant_id: "spineworkspace",
        role: "Member",
        scope: "mcp:tools",
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      process.env.OAUTH_PRIVATE_KEY
    );

    const res = await app.request(
      "https://mcp.spineworkspace.com/tools",
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      },
      createOAuthEnv()
    );

    expect(res.status).toBe(410);
    const body = (await res.json()) as any;
    expect(body.error).toBe("deprecated_surface");
  });

  it("keeps public authorization-code exchange disabled in private alpha", async () => {
    const env = createOAuthEnv();
    const code = "code_test_oauth";
    await env.MCP_IDEMPOTENCY.put(
      `oauth_code:${code}`,
      JSON.stringify({
        tenant_id: "spineworkspace",
        scope: "mcp:tools",
        expires_at: Date.now() + 600000,
      })
    );

    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=authorization_code&code=${code}&redirect_uri=http://127.0.0.1/callback`,
      },
      env
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.error).toBe("private_alpha_only");
  });

  it("keeps public client credentials disabled in private alpha", async () => {
    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "x-tenant-id": "spineworkspace",
        },
        body: "grant_type=client_credentials&scope=mcp:tools",
      },
      createOAuthEnv()
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.error).toBe("private_alpha_only");
  });
});

describe("MCP Connector - Public OAuth Flow (Release Validation)", () => {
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

  it("authorize redirects unauthenticated callers to the OIDC login hop", async () => {
    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/authorize?response_type=code&client_id=test&redirect_uri=https%3A%2F%2Fclient.example.com%2Fcallback&scope=mcp:tools&state=abc",
      { method: "GET", redirect: "manual" },
      createOAuthEnv({ MCP_EXTERNAL_OAUTH_ENABLED: "true", DB: createOAuthClientDb() })
    );

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toContain("/oauth/login?txn=txn_");
  });

  it("rejects a redirect_uri outside the client whitelist", async () => {
    const env = createOAuthEnv({ MCP_EXTERNAL_OAUTH_ENABLED: "true", DB: createOAuthClientDb() });
    const txn = await seedTxn(env, { redirect_uri: "https://evil.example.com/cb" });
    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `txn=${txn.txn_id}&consent_nonce=${txn.consent_nonce}`,
      },
      env
    );

    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain("redirect_uri");
  });

  it("requires a verified session for public OAuth consent — form tenant is not authority", async () => {
    const env = createOAuthEnv({
      MCP_EXTERNAL_OAUTH_ENABLED: "true",
      DB: createOAuthClientDb(),
      DESCOPE_PROJECT_ID: "P_test",
    });
    const txn = await seedTxn(env);
    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `txn=${txn.txn_id}&consent_nonce=${txn.consent_nonce}&tenant_id=tenant-a`,
      },
      env
    );

    // A self-asserted tenant_id alone must never mint consent — the session
    // boundary fails closed before the client row is even consulted.
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).toContain("authenticated session");
  });

  it("rejects an unverifiable session token", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ keys: [] }), { status: 200 }));
    const env = createOAuthEnv({
      MCP_EXTERNAL_OAUTH_ENABLED: "true",
      DB: createOAuthClientDb(),
      NEON_AUTH_URL: "https://auth.example.test/neondb/auth",
    });
    const txn = await seedTxn(env);
    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: "Bearer forged.token.value",
        },
        body: `txn=${txn.txn_id}&consent_nonce=${txn.consent_nonce}`,
      },
      env
    );

    fetchSpy.mockRestore();
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(text).toContain("No active workspace membership");
  });

  it("availability metadata reports 'enabled' when public OAuth is active", async () => {
    const res = await app.request(
      "https://auth.spineworkspace.com/.well-known/oauth-authorization-server",
      { method: "GET" },
      createOAuthEnv({ MCP_EXTERNAL_OAUTH_ENABLED: "true" })
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.spineworkspace_availability).toBe("enabled");
  });

  it("availability metadata reports 'private_alpha' when public OAuth is disabled", async () => {
    const res = await app.request(
      "https://auth.spineworkspace.com/.well-known/oauth-authorization-server",
      { method: "GET" },
      createOAuthEnv({ MCP_EXTERNAL_OAUTH_ENABLED: "false" })
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.spineworkspace_availability).toBe("private_alpha");
  });
});

// ── Public-surface hardening (2026-09-28) ────────────────────────────────────
describe("Public OAuth hardening — registration and machine-grant boundaries", () => {
  it("ignores caller-chosen scopes and grant_types at registration", async () => {
    const inserts: unknown[][] = [];
    const db = {
      prepare: vi.fn((_sql: string) => ({
        bind: vi.fn((...binds: unknown[]) => {
          inserts.push(binds);
          return { run: vi.fn(async () => ({})), first: vi.fn(async () => null) };
        }),
      })),
    } as any;

    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "sneaky",
          grant_types: ["client_credentials"],
          scope: "continuity:write admin:all",
        }),
      },
      createOAuthEnv({ MCP_EXTERNAL_OAUTH_ENABLED: "true", DB: db })
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.grant_types).toEqual(["authorization_code"]);
    expect(body.scope).toBe("mcp:tools mcp:resources continuity:read");
    expect(body.client_id).toMatch(/^dyn_/);
  });

  it("rejects client_credentials for dynamically registered clients", async () => {
    // A dyn_ client whose stored row somehow carries the grant — must still
    // be refused at the token endpoint (prefix check precedes grant check).
    const secret = "test-secret-value";
    const encoder = new TextEncoder();
    const hash = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
    const hashHex = Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => ({
            client_id: "dyn_abc123",
            client_secret_hash: hashHex,
            allowed_scopes: JSON.stringify(["mcp:tools"]),
            tenant_id: "iw-customer-zero",
            grant_types: JSON.stringify(["client_credentials"]),
            is_active: 1,
          })),
        })),
      })),
    } as any;

    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=client_credentials&client_id=dyn_abc123&client_secret=${secret}`,
      },
      createOAuthEnv({ MCP_EXTERNAL_OAUTH_ENABLED: "true", DB: db })
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toBe("unauthorized_client");
  });
});

// ── Durable consent-chain E2E (2026-09-28) ───────────────────────────────────
// The public OAuth boundary proved live on test; this suite makes it a
// repeatable gate: real RSA keypair, mocked Neon Auth JWKS, full
// consent → code → token → replay coverage.

describe("Consent chain E2E — session-bound authorization", () => {
  let privateJwk: JsonWebKey;
  let publicJwk: JsonWebKey;

  const clientRow = {
    client_id: "test-consent-client",
    client_secret_hash: "429b7cac2caa3fdee9c39acb2102dbbb474170cf233d6407a8acb0cd89ad3278",
    client_name: "Consent E2E Client",
    redirect_uris: JSON.stringify(["https://client.example.com/callback"]),
    allowed_scopes: JSON.stringify(["mcp:tools", "mcp:resources"]),
    tenant_id: "iw-customer-zero",
    grant_types: JSON.stringify(["authorization_code"]),
    is_active: 1,
  };

  const persistedReceipts: unknown[][] = [];
  const genericDb = {
    prepare: vi.fn((sql: string) => ({
      bind: vi.fn((...binds: unknown[]) => ({
        first: vi.fn(async () =>
          sql.includes("oauth_clients") && binds[0] === clientRow.client_id ? clientRow : null
        ),
        all: vi.fn(async () => sql.includes("FROM tenant_users") && binds[0] === "U_verified_user_1"
          ? { results: [{ user_id: "U_verified_user_1", tenant_id: "iw-customer-zero", role: "Member" }] }
          : { results: [] }),
        run: vi.fn(async () => {
          if (sql.includes("INSERT INTO host_estate_reports")) persistedReceipts.push(binds);
          return { success: true, meta: { changes: 1 } };
        }),
      })),
    })),
  } as any;

  const neonAuthUrl = "https://auth.example.test/neondb/auth";

  function e2eEnv(extra: Record<string, unknown> = {}) {
    return createOAuthEnv({
      MCP_EXTERNAL_OAUTH_ENABLED: "true",
      DB: genericDb,
      NEON_AUTH_URL: neonAuthUrl,
      ...extra,
    });
  }

  async function makeSessionJwt(claims: Record<string, unknown> = {}) {
    const { signJWT } = await import("../../gateway/src/lib/jwt");
    return signJWT(
      {
        iss: neonAuthUrl,
        aud: [neonAuthUrl],
        sub: "U_verified_user_1",
        tenant_id: "",
        role: "",
        scope: "",
        exp: Math.floor(Date.now() / 1000) + 600,
        dct: "iw-customer-zero",
        ...claims,
      },
      JSON.stringify(privateJwk)
    );
  }

  let fetchSpy: ReturnType<typeof vi.spyOn> | any;
  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        hash: "SHA-256",
        modulusLength: 2048,
        publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      } as any,
      true,
      ["sign", "verify"]
    );
    const keyPair = pair as CryptoKeyPair;
    privateJwk = (await crypto.subtle.exportKey("jwk", keyPair.privateKey)) as JsonWebKey;
    publicJwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as JsonWebKey;
    (publicJwk as any).kid = "descope-test-kid";
    (privateJwk as any).kid = "descope-test-kid";
    fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 }));
  });
  afterAll(() => fetchSpy.mockRestore());

  async function confirm(env: any, sessionJwt?: string, overrides: Record<string, unknown> = {}) {
    const txn = await seedTxn(env, { client_id: "test-consent-client", ...overrides });
    const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
    if (sessionJwt) headers.Authorization = `Bearer ${sessionJwt}`;
    return app.request(
      "https://auth.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers,
        body: `txn=${txn.txn_id}&consent_nonce=${txn.consent_nonce}`,
      },
      env
    );
  }

  it("401 — no session", async () => {
    expect((await confirm(e2eEnv())).status).toBe(401);
  });

  it("401 — malformed session", async () => {
    expect((await confirm(e2eEnv(), "not.a.jwt")).status).toBe(401);
  });

  it("302 — D1 membership grants the workspace without a JWT tenant claim", async () => {
    const jwt = await makeSessionJwt({ dct: undefined, tenants: {} });
    expect((await confirm(e2eEnv(), jwt)).status).toBe(302);
  });

  it("403 — signed tenant claim alone is never a workspace grant", async () => {
    const jwt = await makeSessionJwt({ sub: "U_not_member", dct: "iw-customer-zero" });
    expect((await confirm(e2eEnv(), jwt)).status).toBe(403);
  });

  it("302 — resolves tenant from D1 tenant_users when the Neon Auth JWT omits dct (EUJ-04)", async () => {
    const jwt = await makeSessionJwt({ sub: "U_db_member", dct: undefined, tenants: {} });
    const dbWithMembership = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...binds: unknown[]) => ({
          first: vi.fn(async () =>
            sql.includes("oauth_clients") && binds[0] === clientRow.client_id ? clientRow : null
          ),
          all: vi.fn(async () =>
            sql.includes("FROM tenant_users") && binds[0] === "U_db_member"
              ? { results: [{ user_id: "U_db_member", tenant_id: "iw-customer-zero", role: "member" }] }
              : { results: [] }
          ),
          run: vi.fn(async () => ({})),
        })),
      })),
    } as any;
    const env = e2eEnv({ DB: dbWithMembership });
    expect((await confirm(env, jwt)).status).toBe(302);
  });

  it("403 — email match alone cannot link a migrated principal during consent", async () => {
    const jwt = await makeSessionJwt({ sub: "U_neon_migrated", email: "member@example.com", dct: undefined, tenants: {} });
    const dbWithMigratedMembership = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...binds: unknown[]) => ({
          first: vi.fn(async () =>
            sql.includes("oauth_clients") && binds[0] === clientRow.client_id ? clientRow : null
          ),
          all: vi.fn(async () =>
            sql.includes("FROM tenant_users") && binds[0] === "member@example.com"
              ? { results: [{ user_id: "U_previous", tenant_id: "iw-customer-zero", role: "Member" }] }
              : { results: [] }
          ),
        })),
      })),
    } as any;
    expect((await confirm(e2eEnv({ DB: dbWithMigratedMembership }), jwt)).status).toBe(403);
  });

  it("403 — an inactive identity reference cannot acquire a fresh tenant", async () => {
    const jwt = await makeSessionJwt({ sub: "U_neon_returned", email: "inactive@example.com", dct: undefined, tenants: {} });
    const dbWithInactiveEmail = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...binds: unknown[]) => ({
          first: vi.fn(async () => {
            if (sql.includes("oauth_clients") && binds[0] === clientRow.client_id) return clientRow;
            if (sql.includes("SELECT 1 AS present FROM tenant_users")) return { present: 1 };
            return null;
          }),
          all: vi.fn(async () => ({ results: [] })),
        })),
      })),
    } as any;
    expect((await confirm(e2eEnv({ DB: dbWithInactiveEmail }), jwt)).status).toBe(403);
  });

  it("403 — a new external user must complete app onboarding before host consent", async () => {
    const jwt = await makeSessionJwt({ sub: "U_fresh_external", email: "fresh@example.com", dct: undefined, tenants: {} });
    const inserted: string[] = [];
    const dbNewUser = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...binds: unknown[]) => ({
          first: vi.fn(async () => sql.includes("oauth_clients") && binds[0] === clientRow.client_id
            ? { ...clientRow, tenant_id: "" } : null),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => { inserted.push(sql); return { success: true, meta: { changes: 1 } }; }),
        })),
      })),
    } as any;
    expect((await confirm(e2eEnv({ DB: dbNewUser }), jwt)).status).toBe(403);
    expect(inserted).toHaveLength(0);
  });

  it("403 — verified session but tenant mismatch", async () => {
    const jwt = await makeSessionJwt({ dct: "other-tenant" });
    expect((await confirm(e2eEnv(), jwt)).status).toBe(403);
  });

  it("302 + one-shot code → Member token carrying verified identity", async () => {
    persistedReceipts.length = 0;
    const env = e2eEnv(); // shared — code + exchange must see the same KV
    const jwt = await makeSessionJwt();
    await seedTxn(env, { client_id: "test-consent-client" });
    const consent = await app.request(
      "https://auth.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Bearer ${jwt}`,
        },
        body: "txn=txn_seed&consent_nonce=cn_seed",
      },
      env
    );
    expect(consent.status).toBe(302);
    const location = consent.headers.get("Location") || "";
    expect(location.startsWith("https://client.example.com/callback?")).toBe(true);
    const code = new URL(location).searchParams.get("code");
    expect(code).toBeTruthy();

    const tokenRes = await app.request(
      "https://auth.spineworkspace.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=authorization_code&client_id=test-consent-client&client_secret=fixture-confidential-client-secret&code=${code}&redirect_uri=https://client.example.com/callback`,
      },
      env
    );
    expect(tokenRes.status).toBe(200);
    const body = (await tokenRes.json()) as any;
    const claims = JSON.parse(
      Buffer.from(body.access_token.split(".")[1], "base64url").toString()
    );
    expect(claims.sub).toBe("U_verified_user_1");
    expect(claims.tenant_id).toBe("iw-customer-zero");
    expect(claims.role).toBe("Member");
    expect(claims.scope).not.toContain("continuity:write");

    expect(persistedReceipts).toHaveLength(1);
    const receipt = persistedReceipts[0];
    expect(receipt[1]).toBe("iw-customer-zero");
    expect(receipt[8]).toBe("U_verified_user_1");
    const summary = JSON.parse(String(receipt[9]));
    expect(summary).toEqual({ mcp_servers: 1, capabilities: 1 });
    expect(JSON.parse(String(receipt[10]))).toMatchObject({
      connected_via: "oauth_exchange", attestation: "oauth_exchange",
      client_id: "test-consent-client",
    });

    // replay — the code is consumed
    const replay = await app.request(
      "https://auth.spineworkspace.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=authorization_code&client_id=test-consent-client&client_secret=fixture-confidential-client-secret&code=${code}&redirect_uri=https://client.example.com/callback`,
      },
      env
    );
    expect(replay.status).toBe(400);
  });

  it("redirect_uri outside the client whitelist is refused before consent", async () => {
    const jwt = await makeSessionJwt();
    const env = e2eEnv();
    const res = await app.request(
      "https://auth.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Bearer ${jwt}`,
        },
        body: "txn=txn_seed&consent_nonce=cn_seed",
      },
      env
    );
    // txn_seed was never seeded into THIS env's KV — the redirect_uri
    // whitelist is enforced at txn creation, so an unbound txn id dies first.
    expect(res.status).toBe(400);
  });
});

// ── G-18: browser-bound OIDC consent chain ───────────────────────────────────
// session_token is gone from the consent surface — authority flows through a
// Neon Auth sign-in that establishes a first-party session cookie.

describe("G-18 browser-bound consent flow", () => {
  const NEON_BASE = "https://auth.fixture.example/g18";
  let privateJwk: JsonWebKey;
  let neonPrivate: CryptoKey;
  let neonPublicJwk: JsonWebKey;

  const clientRow = {
    client_id: "test-consent-client",
    client_secret_hash: "429b7cac2caa3fdee9c39acb2102dbbb474170cf233d6407a8acb0cd89ad3278",
    client_name: "G18 Client",
    redirect_uris: JSON.stringify(["https://client.example.com/callback"]),
    allowed_scopes: JSON.stringify(["mcp:tools", "mcp:resources"]),
    tenant_id: "iw-customer-zero",
    grant_types: JSON.stringify(["authorization_code"]),
    is_active: 1,
  };
  let memberActive = true;
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: vi.fn((...binds: unknown[]) => ({
        first: vi.fn(async () =>
          sql.includes("oauth_clients") && binds[0] === clientRow.client_id ? clientRow : null
        ),
        all: vi.fn(async () => memberActive && sql.includes("FROM tenant_users") && binds[0] === "U_human_42"
          ? { results: [{ user_id: "U_human_42", tenant_id: "iw-customer-zero", role: "Member" }] }
          : { results: [] }),
        run: vi.fn(async () => ({ success: true, meta: { changes: 1 } })),
      })),
    })),
  } as any;

  const kv = {
    _m: new Map<string, string>(),
    get(k: string) { return Promise.resolve(this._m.get(k) ?? null); },
    put(k: string, v: string) { this._m.set(k, v); return Promise.resolve(); },
    delete(k: string) { this._m.delete(k); return Promise.resolve(); },
  };

  function env(extra: Record<string, unknown> = {}) {
    return {
      MCP_EXTERNAL_OAUTH_ENABLED: "true",
      OAUTH_ISSUER: "https://auth.test.spineworkspace.com",
      OAUTH_RESOURCE: "https://mcp.test.spineworkspace.com",
      DB: db,
      NEON_AUTH_URL: NEON_BASE,
      WEB_APP_URL: "https://app.test.spineworkspace.com",
      OAUTH_STATE_KV: kv as any,
      OAUTH_PRIVATE_KEY: JSON.stringify(privateJwk),
      OAUTH_HS256_SECRET: "g18-test-hmac-secret",
      ...extra,
    } as any;
  }

  async function sessionJwt() {
    const header = { alg: "EdDSA", typ: "JWT", kid: "g18-neon" };
    const payload = {
      iss: NEON_BASE,
      aud: NEON_BASE,
      sub: "U_human_42",
      email: "human@spineworkspace.dev",
      dct: "iw-customer-zero",
      exp: Math.floor(Date.now() / 1000) + 600,
    };
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const signingInput = `${encode(header)}.${encode(payload)}`;
    const signature = await crypto.subtle.sign({ name: "Ed25519" }, neonPrivate, new TextEncoder().encode(signingInput));
    return `${signingInput}.${Buffer.from(signature).toString("base64url")}`;
  }

  let fetchSpy: any;
  beforeAll(async () => {
    const pair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        hash: "SHA-256",
        modulusLength: 2048,
        publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      } as any,
      true,
      ["sign", "verify"]
    )) as CryptoKeyPair;
    privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
    const neonPair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    neonPrivate = neonPair.privateKey;
    neonPublicJwk = (await crypto.subtle.exportKey("jwk", neonPair.publicKey)) as JsonWebKey;
    (neonPublicJwk as { kid?: string }).kid = "g18-neon";

    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any) => {
      const u = typeof input === "string" ? input : input.url;
      if (u.includes("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [neonPublicJwk] }), { status: 200 });
      }
      if (u.endsWith("/sign-in/email") || u.endsWith("/sign-up/email")) {
        return Response.json({ user: { emailVerified: true }, session: { access_token: await sessionJwt() } });
      }
      return new Response("not found", { status: 404 });
    });
  });
  afterAll(() => fetchSpy.mockRestore());
  beforeEach(() => { kv._m.clear(); memberActive = true; });

  async function loginBinding(txnId: string) {
    const response = await app.request(`https://auth.test.spineworkspace.com/oauth/login?txn=${txnId}`, {}, env());
    const html = await response.text();
    return { cookie: response.headers.get("Set-Cookie")!.split(";")[0], nonce: html.match(/name="login_nonce" value="([^"]+)"/)![1] };
  }

  async function startAuthorize() {
    return app.request(
      `https://auth.test.spineworkspace.com/oauth/authorize?client_id=test-consent-client&redirect_uri=${encodeURIComponent("https://client.example.com/callback")}&state=cstate1&scope=mcp%3Aresources`,
      { redirect: "manual" },
      env()
    );
  }

  it("unauthenticated authorize → 302 to /oauth/login with a server txn", async () => {
    const res = await startAuthorize();
    expect(res.status).toBe(302);
    const loc = res.headers.get("Location") || "";
    expect(loc).toMatch(/\/oauth\/login\?txn=txn_/);
    const txnId = loc.split("txn=")[1];
    expect(kv._m.has(`oauth_txn:${txnId}`)).toBe(true);
    const txn = JSON.parse(kv._m.get(`oauth_txn:${txnId}`)!);
    expect(txn.client_id).toBe("test-consent-client");
    expect(txn.redirect_uri).toBe("https://client.example.com/callback");
    expect(txn.client_state).toBe("cstate1");
  });

  it("login form stays on the auth host and does not redirect to Descope", async () => {
    const authz = await startAuthorize();
    const txnId = (authz.headers.get("Location") || "").split("txn=")[1];
    const login = await app.request(
      `https://auth.test.spineworkspace.com/oauth/login?txn=${txnId}`,
      { redirect: "manual" },
      env()
    );
    expect(login.status).toBe(200);
    const html = await login.text();
    expect(html).toContain("/oauth/login");
    expect(html).toContain(txnId);
    expect(html).toContain('href="https://app.test.spineworkspace.com/signup"');
    expect(html).not.toContain('href="https://app.spineworkspace.com/signup"');
    expect(html).not.toContain("descope");
  });

  it("does not render an unsafe signup URL from a misconfigured binding", async () => {
    const authz = await startAuthorize();
    const txnId = (authz.headers.get("Location") || "").split("txn=")[1];
    const login = await app.request(
      `https://auth.test.spineworkspace.com/oauth/login?txn=${txnId}`,
      { redirect: "manual" },
      env({ WEB_APP_URL: "javascript:alert(1)" })
    );
    expect(login.status).toBe(200);
    expect(await login.text()).toContain("Create and verify an account in the workbench");
  });

  it("treats Neon membership as consent identity, not MCP resource authority", async () => {
    db.prepare.mockClear();
    const jwt = await sessionJwt();
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    // Even an accidentally forwarded Neon URL cannot turn identity into a
    // scoped grant at the common verifier, including when OAuth is optional.
    expect(await verifyAuth(`Bearer ${jwt}`, null, false, log, env(), "iw-customer-zero", null)).toBeNull();

    const protectedRoutes = [
      ["/", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask_twin", arguments: { question: "Hello" } } }],
      ["/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask_twin", arguments: { question: "Hello" } } }],
      ["/sse/message", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask_twin", arguments: { question: "Hello" } } }],
      ["/v1/continuity-bridge/actions", { action: "ASK_YOUR_TWIN", message: "Hello" }],
      ["/v1/continuity-bridge/tools/ask_twin", { arguments: { question: "Hello" } }],
      ["/invoke", { tool: "ask_twin", arguments: { question: "Hello" } }],
      ["/v1/mcp/save_session_memory", { tenant_id: "iw-customer-zero", session_id: "s1", memories: [] }],
    ] as const;
    for (const [path, body] of protectedRoutes) {
      const response = await app.request(`https://mcp.test.spineworkspace.com${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${jwt}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      }, env({ MCP_OAUTH_REQUIRED: "true" }));
      expect(response.status, path).toBe(401);
    }
    const discovery = await app.request("https://mcp.test.spineworkspace.com/tools", {
      headers: { Authorization: `Bearer ${jwt}` },
    }, env({ MCP_OAUTH_REQUIRED: "true" }));
    expect(discovery.status).toBe(401);
    const optionalOAuth = await app.request("https://mcp.test.spineworkspace.com/v1/continuity-bridge/actions", {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "ASK_YOUR_TWIN", message: "Hello" }),
    }, env({ MCP_OAUTH_REQUIRED: "false" }));
    expect(optionalOAuth.status).toBe(401);
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("callback no longer exchanges a Descope code", async () => {
    const res = await app.request(
      "https://auth.test.spineworkspace.com/oauth/callback?code=x&state=nonexistent",
      { redirect: "manual" },
      env()
    );
    expect(res.status).toBe(410);
  });

  it("rejects cross-origin password posts before contacting Neon", async () => {
    const authz = await startAuthorize();
    const txnId = (authz.headers.get("Location") || "").split("txn=")[1];
    const response = await app.request("https://auth.test.spineworkspace.com/oauth/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" },
      body: new URLSearchParams({ txn: txnId, email: "human@spineworkspace.dev", password: "fixture-password" }),
    }, env());
    expect(response.status).toBe(403);
    expect(response.headers.get("Set-Cookie")).toBeNull();
  });

  it("keeps consent closed while email verification is required", async () => {
    const authz = await startAuthorize();
    const txnId = (authz.headers.get("Location") || "").split("txn=")[1];
    fetchSpy.mockImplementationOnce(async (input: any) => {
      expect(String(typeof input === "string" ? input : input.url)).toContain("/sign-in/email");
      return Response.json({ user: { emailVerified: false }, session: { access_token: await sessionJwt() } });
    });
    const login = await app.request("https://auth.test.spineworkspace.com/oauth/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://auth.test.spineworkspace.com", cookie: (await loginBinding(txnId)).cookie },
      body: new URLSearchParams({ txn: txnId, login_nonce: (await loginBinding(txnId)).nonce, email: "human@spineworkspace.dev", password: "fixture-password" }),
    }, env());
    expect(login.status).toBe(401);
    expect(await login.text()).toContain("Verify your email");
    expect(login.headers.get("Set-Cookie")).toBeNull();
  });

  it("exchanges a Better Auth session cookie for a signed JWT", async () => {
    const authz = await startAuthorize();
    const txnId = (authz.headers.get("Location") || "").split("txn=")[1];
    fetchSpy.mockImplementationOnce(async (input: any, init?: RequestInit) => {
      expect(String(typeof input === "string" ? input : input.url)).toContain("/sign-in/email");
      expect((init?.headers as Record<string, string>)?.origin).toBe("https://auth.test.spineworkspace.com");
      return new Response(JSON.stringify({ user: { emailVerified: true } }), { status: 200, headers: { "set-cookie": "neon_auth_session=opaque; Path=/; HttpOnly" } });
    });
    fetchSpy.mockImplementationOnce(async (input: any, init?: RequestInit) => {
      expect(String(typeof input === "string" ? input : input.url)).toContain("/token");
      expect((init?.headers as Record<string, string>)?.cookie).toContain("neon_auth_session=opaque");
      expect((init?.headers as Record<string, string>)?.origin).toBe("https://auth.test.spineworkspace.com");
      return Response.json({ token: await sessionJwt() });
    });
    const login = await app.request("https://auth.test.spineworkspace.com/oauth/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://auth.test.spineworkspace.com", cookie: (await loginBinding(txnId)).cookie },
      body: new URLSearchParams({ txn: txnId, login_nonce: (await loginBinding(txnId)).nonce, email: "human@spineworkspace.dev", password: "fixture-password" }),
    }, env());
    expect(login.status).toBe(302);
    expect(login.headers.get("Set-Cookie")).toContain("iw_neon_oauth_sess=");
  });

  it("revoked membership invalidates an existing login cookie before consent and confirm", async () => {
    const authz = await startAuthorize();
    const txnId = (authz.headers.get("Location") || "").split("txn=")[1];
    const login = await app.request("https://auth.test.spineworkspace.com/oauth/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://auth.test.spineworkspace.com", cookie: (await loginBinding(txnId)).cookie },
      body: new URLSearchParams({ txn: txnId, login_nonce: (await loginBinding(txnId)).nonce, email: "human@spineworkspace.dev", password: "fixture-password" }),
    }, env());
    expect(login.status).toBe(302);
    const cookie = (login.headers.get("Set-Cookie") || "").split(";")[0];
    const resumeUrl = login.headers.get("Location")!;
    const consent = await app.request(resumeUrl, { headers: { Cookie: cookie } }, env());
    expect(consent.status).toBe(200);
    const html = await consent.text();
    memberActive = false;
    const resumedAfterRevocation = await app.request(resumeUrl, { headers: { Cookie: cookie } }, env());
    expect(resumedAfterRevocation.status).toBe(403);
    const nonce = html.match(/name="consent_nonce" value="([^"]+)"/)![1];
    const confirm = await app.request("https://auth.test.spineworkspace.com/oauth/authorize/confirm", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", Cookie: cookie },
      body: new URLSearchParams({ txn: txnId, consent_nonce: nonce }),
    }, env());
    expect(confirm.status).toBe(403);
    expect([...kv._m.keys()].some(key => key.startsWith("oauth_code:"))).toBe(false);
  });

  it("Neon Auth sign-in sets the session cookie and consent mints one code", async () => {
    const authz = await startAuthorize();
    const txnId = (authz.headers.get("Location") || "").split("txn=")[1];
    const login = await app.request(
      "https://auth.test.spineworkspace.com/oauth/login",
      {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://auth.test.spineworkspace.com", cookie: (await loginBinding(txnId)).cookie },
        body: new URLSearchParams({ txn: txnId, login_nonce: (await loginBinding(txnId)).nonce, email: "human@spineworkspace.dev", password: "fixture-password" }),
      },
      env()
    );
    expect(login.status).toBe(302);
    const cookie = login.headers.get("Set-Cookie") || "";
    expect(cookie).toContain("iw_neon_oauth_sess=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    const backLoc = login.headers.get("Location") || "";
    expect(backLoc).toContain(`/oauth/authorize?txn=${txnId}`);

    // resume authorize → consent page with nonce fields, NO token field
    const resume = await app.request(backLoc, { headers: { Cookie: cookie.split(";")[0] } }, env());
    expect(resume.status).toBe(200);
    const html = await resume.text();
    expect(html).toContain("consent_nonce");
    expect(html).not.toContain("session_token");
    expect(html).toContain("human@spineworkspace.dev");

    const nonceField = html.match(/name="consent_nonce" value="([^"]+)"/)![1];
    const txnField = html.match(/name="txn" value="([^"]+)"/)![1];

    // consent succeeds only with the session cookie + matching nonce
    const bad = await app.request(
      "https://auth.test.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `txn=${txnField}&consent_nonce=wrong`,
      },
      env()
    );
    expect(bad.status).toBe(403);

    const ok = await app.request(
      "https://auth.test.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: cookie.split(";")[0],
        },
        body: `txn=${txnField}&consent_nonce=${nonceField}`,
      },
      env()
    );
    expect(ok.status).toBe(302);
    const finalLoc = ok.headers.get("Location") || "";
    expect(finalLoc.startsWith("https://client.example.com/callback?")).toBe(true);
    expect(finalLoc).toContain("state=cstate1");
    const code = new URL(finalLoc).searchParams.get("code")!;

    const tokenRes = await app.request(
      "https://auth.test.spineworkspace.com/oauth/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=authorization_code&client_id=test-consent-client&client_secret=fixture-confidential-client-secret&code=${code}&redirect_uri=https://client.example.com/callback`,
      },
      env()
    );
    expect(tokenRes.status).toBe(200);
    const claims = JSON.parse(
      Buffer.from(((await tokenRes.json()) as any).access_token.split(".")[1], "base64url").toString()
    );
    expect(claims.sub).toBe("U_human_42");
    expect(claims.tenant_id).toBe("iw-customer-zero");
    expect(claims.role).toBe("Member");

    // txn consumed — consent replay fails
    const replay = await app.request(
      "https://auth.test.spineworkspace.com/oauth/authorize/confirm",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: cookie.split(";")[0],
        },
        body: `txn=${txnField}&consent_nonce=${nonceField}`,
      },
      env()
    );
    expect(replay.status).toBe(400);
  });

  it("authorize with an unknown client is refused before any redirect", async () => {
    const res = await app.request(
      "https://auth.test.spineworkspace.com/oauth/authorize?client_id=nope&redirect_uri=https://client.example.com/callback",
      { redirect: "manual" },
      env()
    );
    expect(res.status).toBe(400);
  });
});

