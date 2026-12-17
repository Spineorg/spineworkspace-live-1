/**
 * Empirical Adversarial Challenge: Requirements R1 & R2
 *
 * Stress-tests:
 * 1. Zero-trust ingress header stripping (case-insensitivity, whitespace, tampering)
 * 2. Header forgery defense: client-injected trust headers vs verified JWT claims
 * 3. Strict JWT stamping: x-host-adapter stamped ONLY from verified claims, purged if absent
 * 4. Unauthenticated and malformed token probes on /mcp
 */

import { describe, it, expect, vi, beforeAll } from "vitest";
import { createHmac } from "node:crypto";
import { GATEWAY_TRUST_HEADERS, stripClientTrustHeaders } from "./trust-headers";
import { signJWT } from "./lib/jwt";
import gateway from "./index";

function base64Url(str: string): string {
  return Buffer.from(str)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function mintHS256(payload: Record<string, unknown>, secret: string): string {
  const header = { alg: "HS256", typ: "JWT", kid: "test-hs256-key" };
  const hB64 = base64Url(JSON.stringify(header));
  const pB64 = base64Url(JSON.stringify(payload));
  const data = `${hB64}.${pB64}`;
  const sig = createHmac("sha256", secret)
    .update(data)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `${data}.${sig}`;
}

const TEST_SECRET = "super-secret-oauth-hs256-key-32-chars-long!";
const TARGET_TENANT = "iw-customer-zero";
const TARGET_USER = "user-test-uuid-123";

describe("Empirical Challenge R1: Header Forgery & Ingress Stripping", () => {
  it("all 19 GATEWAY_TRUST_HEADERS are stripped regardless of casing or formatting", () => {
    const headers = new Headers({
      "content-type": "application/json",
      authorization: "Bearer dummy",
      "x-custom-header": "preserve-me",
    });

    // Populate every single trust header with an attacker payload
    for (const h of GATEWAY_TRUST_HEADERS) {
      headers.set(h, `forged-${h}`);
    }

    // Also populate with mixed-case and uppercase variants
    headers.set("X-HOST-ADAPTER", "forged-chatgpt");
    headers.set("X-Tenant-Id", "forged-tenant");
    headers.set("X-USER-ID", "forged-user");
    headers.set("CF-WORKER", "forged-cf-worker");
    headers.set("X-IW-GATEWAY-AUTH", "forged-auth-token");
    headers.set("X-Actor-Access", "admin");

    stripClientTrustHeaders(headers);

    // Verify all 19 trust headers are completely deleted
    for (const h of GATEWAY_TRUST_HEADERS) {
      expect(headers.get(h)).toBeNull();
      expect(headers.get(h.toUpperCase())).toBeNull();
    }

    // Verify non-trust headers are preserved
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("authorization")).toBe("Bearer dummy");
    expect(headers.get("x-custom-header")).toBe("preserve-me");
  });

  it("handles whitespace and tricky values in client trust headers before stripping", () => {
    const headers = new Headers();
    headers.set("x-host-adapter", "   chatgpt   ");
    headers.set("x-tenant-id", "attacker \t\n");
    headers.set("cf-worker", "   spineworkspace-gateway   ");

    stripClientTrustHeaders(headers);

    expect(headers.get("x-host-adapter")).toBeNull();
    expect(headers.get("x-tenant-id")).toBeNull();
    expect(headers.get("cf-worker")).toBeNull();
  });
});

describe("Empirical Challenge R1: Gateway /mcp Route Ingress & Host-Adapter Stamping", () => {
  let mockMcpConnectorFetch: ReturnType<typeof vi.fn>;
  let mockEnv: any;

  beforeAll(() => {
    mockMcpConnectorFetch = vi.fn(async (_req: Request) => {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    mockEnv = {
      OAUTH_HS256_SECRET: TEST_SECRET,
      MCP_CONNECTOR: { fetch: mockMcpConnectorFetch },
      CONNECTOR: { fetch: vi.fn() },
      GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-internal-secret-xyz",
      ALLOWED_ORIGINS: "https://app.spineworkspace.com",
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: {
        get: vi.fn(async () => null),
        put: vi.fn(async () => {}),
      },
    };
  });

  it("stamps x-host-adapter: chatgpt strictly from verified JWT claims while stripping forged client headers", async () => {
    const now = Math.floor(Date.now() / 1000);
    const validToken = mintHS256(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: TARGET_USER,
        tenant_id: TARGET_TENANT,
        role: "owner",
        host_adapter: "chatgpt",
        scope: "continuity:read continuity:approve",
        iat: now,
        exp: now + 3600,
      },
      TEST_SECRET
    );

    // Attacker crafts a request with forged headers attempting to hijack identity and host adapter
    const req = new Request("https://gateway.spineworkspace.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${validToken}`,
        // ATTACK PAYLOADS IN CLIENT HEADERS:
        "x-host-adapter": "malicious_injected_claude",
        "x-tenant-id": "evil-tenant-attacker",
        "x-user-id": "evil-user-attacker",
        "x-user-role": "super-admin",
        "cf-worker": "fake-cf-worker",
        "x-iw-gateway-auth": "forged-auth",
        "x-actor-access": "admin",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(200);

    expect(mockMcpConnectorFetch).toHaveBeenCalled();
    const forwardedReq = mockMcpConnectorFetch.mock.calls[0][0] as Request;

    // Verify all forged client headers were stripped and replaced solely with verified claims
    expect(forwardedReq.headers.get("x-tenant-id")).toBe(TARGET_TENANT);
    expect(forwardedReq.headers.get("x-user-id")).toBe(TARGET_USER);
    expect(forwardedReq.headers.get("x-user-role")).toBe("owner");
    expect(forwardedReq.headers.get("x-host-adapter")).toBe("chatgpt");

    // Internal service markers must be set by gateway or stripped, never attacker-controlled
    expect(forwardedReq.headers.get("cf-worker")).toBe("spineworkspace-gateway");
    expect(forwardedReq.headers.get("x-iw-gateway-auth")).toBe("gateway-internal-secret-xyz");
    // Client-supplied actor-access is stripped
    expect(forwardedReq.headers.get("x-actor-access")).toBeNull();
  });

  it("does NOT stamp x-host-adapter when the verified JWT lacks the claim, even if client supplied it", async () => {
    mockMcpConnectorFetch.mockClear();
    const now = Math.floor(Date.now() / 1000);
    const tokenNoAdapter = mintHS256(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: TARGET_USER,
        tenant_id: TARGET_TENANT,
        role: "member",
        // NO host_adapter claim!
        scope: "continuity:read",
        iat: now,
        exp: now + 3600,
      },
      TEST_SECRET
    );

    const req = new Request("https://gateway.spineworkspace.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenNoAdapter}`,
        "x-host-adapter": "spoofed_chatgpt",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });

    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(200);

    const forwardedReq = mockMcpConnectorFetch.mock.calls[0][0] as Request;
    // x-host-adapter MUST NOT be present because token lacks claim and client header was stripped
    expect(forwardedReq.headers.get("x-host-adapter")).toBeNull();
  });

  it("does NOT stamp x-host-adapter when the claim in the JWT is empty or whitespace", async () => {
    mockMcpConnectorFetch.mockClear();
    const now = Math.floor(Date.now() / 1000);
    const tokenWhitespaceAdapter = mintHS256(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: TARGET_USER,
        tenant_id: TARGET_TENANT,
        role: "member",
        host_adapter: "    ",
        scope: "continuity:read",
        iat: now,
        exp: now + 3600,
      },
      TEST_SECRET
    );

    const req = new Request("https://gateway.spineworkspace.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${tokenWhitespaceAdapter}`,
        "x-host-adapter": "chatgpt",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
    });

    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(200);

    const forwardedReq = mockMcpConnectorFetch.mock.calls[0][0] as Request;
    expect(forwardedReq.headers.get("x-host-adapter")).toBeNull();
  });
});

describe("Empirical Challenge R1: Unauthenticated & Malformed Ingress Probes on /mcp", () => {
  let mockEnv: any;

  beforeAll(() => {
    mockEnv = {
      OAUTH_HS256_SECRET: TEST_SECRET,
      MCP_CONNECTOR: { fetch: vi.fn() },
      CONNECTOR: { fetch: vi.fn() },
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: {
        get: vi.fn(async () => null),
        put: vi.fn(async () => {}),
      },
    };
  });

  it("rejects unauthenticated requests to /mcp with HTTP 401 and WWW-Authenticate", async () => {
    const req = new Request("https://gateway.spineworkspace.com/mcp", { method: "GET" });
    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(401);
    const wwwAuth = res.headers.get("www-authenticate");
    expect(wwwAuth).toContain("Bearer");
    const json = (await res.json()) as any;
    expect(json.error).toBe("unauthorized");
  });

  it("rejects non-Bearer authentication schemes with HTTP 401", async () => {
    const req = new Request("https://gateway.spineworkspace.com/mcp", {
      method: "GET",
      headers: { authorization: "Basic dXNlcjpwYXNz" },
    });
    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(401);
  });

  it("rejects expired tokens with HTTP 401 and invalid_token error", async () => {
    const now = Math.floor(Date.now() / 1000);
    const expiredToken = mintHS256(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: TARGET_USER,
        tenant_id: TARGET_TENANT,
        role: "owner",
        iat: now - 7200,
        exp: now - 3600, // expired 1 hour ago
      },
      TEST_SECRET
    );

    const req = new Request("https://gateway.spineworkspace.com/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${expiredToken}` },
      body: JSON.stringify({}),
    });
    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(401);
    const json = (await res.json()) as any;
    expect(json.error).toBe("invalid_token");
    expect(json.message).toContain("expired");
  });

  it("rejects tokens with forged/invalid HS256 signatures with HTTP 401", async () => {
    const now = Math.floor(Date.now() / 1000);
    const forgedToken = mintHS256(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://mcp.spineworkspace.com",
        sub: TARGET_USER,
        tenant_id: TARGET_TENANT,
        role: "owner",
        iat: now,
        exp: now + 3600,
      },
      "attacker-wrong-secret-key-12345"
    );

    const req = new Request("https://gateway.spineworkspace.com/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${forgedToken}` },
      body: JSON.stringify({}),
    });
    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(401);
    const json = (await res.json()) as any;
    expect(json.error).toBe("invalid_token");
  });

  it("rejects tokens with invalid issuer with HTTP 401", async () => {
    const now = Math.floor(Date.now() / 1000);
    const wrongIssuerToken = mintHS256(
      {
        iss: "https://attacker.evil.com",
        aud: "https://mcp.spineworkspace.com",
        sub: TARGET_USER,
        tenant_id: TARGET_TENANT,
        role: "owner",
        iat: now,
        exp: now + 3600,
      },
      TEST_SECRET
    );

    const req = new Request("https://gateway.spineworkspace.com/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${wrongIssuerToken}` },
      body: JSON.stringify({}),
    });
    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(401);
    const json = (await res.json()) as any;
    expect(json.error).toBe("invalid_token");
    expect(json.message).toContain("Invalid issuer");
  });

  it("rejects tokens with invalid audience with HTTP 401", async () => {
    const now = Math.floor(Date.now() / 1000);
    const wrongAudienceToken = mintHS256(
      {
        iss: "https://auth.spineworkspace.com",
        aud: "https://attacker.evil.com",
        sub: TARGET_USER,
        tenant_id: TARGET_TENANT,
        role: "owner",
        iat: now,
        exp: now + 3600,
      },
      TEST_SECRET
    );

    const req = new Request("https://gateway.spineworkspace.com/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${wrongAudienceToken}` },
      body: JSON.stringify({}),
    });
    const res = await gateway.fetch(req, mockEnv, { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any);
    expect(res.status).toBe(401);
    const json = (await res.json()) as any;
    expect(json.error).toBe("invalid_token");
    expect(json.message).toContain("Invalid audience");
  });
});
