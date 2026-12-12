/**
 * SpineWorkspace Gateway - Test Suite
 *
 * Tests for CORS, JWT auth, rate limiting, tenant isolation,
 * route dispatching, and webhook signature verification.
 */

import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { createHmac } from "node:crypto";
import { signJWT } from "./lib/jwt";
import {
  HOST_TO_PROJECTION,
  getProjection,
} from "@spineworkspace/workbench-config/projection-registry/registry";

// =============================================================================
// MOCKS
// =============================================================================

// Service-binding spies. The gateway is decoupled: sibling services are
// reached only through env bindings (env.ADMIN, env.BILLING, env.TENANTS),
// never through in-process imports.
const { mockAdminFetch, mockBillingFetch, mockTenantsFetch } = vi.hoisted(() => ({
  mockAdminFetch: vi.fn((_req?: Request) => new Response("admin ok")),
  mockBillingFetch: vi.fn((_req?: Request) => new Response("billing ok")),
  mockTenantsFetch: vi.fn((_req?: Request) => new Response("tenants ok")),
}));

import gateway from "./index";
import { FakeD1 } from "../../webhook-ingress/src/test-support/fake-d1";
import { internalOnlyProjectionIds } from "@spineworkspace/workbench-config";

let validToken: string;
let tokenNoTenant: string;
let tokenTenantA: string;

beforeAll(async () => {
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

  validToken = await signJWT(
    {
      iss: "https://auth.spineworkspace.com",
      aud: "https://app.spineworkspace.com",
      sub: "user-1",
      email: "user@test.com",
      tenant_id: "t1",
      role: "member",
      scope: "mcp:tools",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    process.env.OAUTH_PRIVATE_KEY
  );

  tokenNoTenant = await signJWT(
    {
      iss: "https://auth.spineworkspace.com",
      aud: "https://app.spineworkspace.com",
      sub: "user-1",
      email: "user@test.com",
      role: "member",
      scope: "mcp:tools",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    process.env.OAUTH_PRIVATE_KEY
  );

  tokenTenantA = await signJWT(
    {
      iss: "https://auth.spineworkspace.com",
      aud: "https://app.spineworkspace.com",
      sub: "user-1",
      email: "user@test.com",
      tenant_id: "tenant-A",
      role: "member",
      scope: "mcp:tools",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    process.env.OAUTH_PRIVATE_KEY
  );
});

// =============================================================================
// HELPERS
// =============================================================================

let currentMockUser: { id: string; email?: string } | null = null;
let currentMockProfile: { tenant_id?: string; role?: string } | null = null;

function createMockDb(workspace?: { id: string; tenantId: string }) {
  return {
    prepare: vi.fn((sql: string) => {
      let boundArgs: any[] = [];
      const stmt = {
        bind: vi.fn((...args: any[]) => {
          boundArgs = args;
          return stmt;
        }),
        first: vi.fn(async () => {
          // Legacy business dispatch still requires a verified current workspace
          // and an explicitly absent domain policy. SQLite/race coverage lives
          // in domain-evidence-boundary.test.ts.
          if (sql.includes("SELECT m.role,m.metadata")) {
            if (!workspace || workspace.id !== boundArgs[0] || workspace.tenantId !== boundArgs[1]) return null;
            const principalId = String(boundArgs[2]);
            return { role: currentMockProfile?.role ?? (principalId.includes("owner") ? "owner" : "member"), metadata: "{}" };
          }
          if (sql.includes("FROM workspaces")) {
            if (!workspace || workspace.tenantId !== boundArgs[0]) return null;
            return { id: workspace.id };
          }
          if (sql.includes("FROM tenant_users")) {
            if (currentMockProfile) {
              return currentMockProfile.tenant_id
                ? {
                    id: currentMockUser?.id || "user-1",
                    tenant_id: currentMockProfile.tenant_id,
                    role: currentMockProfile.role || "member",
                  }
                : null;
            }
            const principalId = (boundArgs[0] as string) || "user-1";
            const role = principalId.includes("owner")
              ? "owner"
              : principalId.includes("viewer")
                ? "viewer"
                : principalId.includes("host")
                  ? "host"
                  : "member";
            return { id: principalId, tenant_id: "t1", role };
          }
          return null;
        }),
        all: vi.fn(async () => {
          if (sql.includes("FROM tenant_users")) {
            if (currentMockProfile) {
              return currentMockProfile.tenant_id
                ? {
                    results: [
                      {
                        id: currentMockUser?.id || "user-1",
                        tenant_id: currentMockProfile.tenant_id,
                        role: currentMockProfile.role || "member",
                      },
                    ],
                  }
                : { results: [] };
            }
            const principalId = (boundArgs[0] as string) || "user-1";
            const role = principalId.includes("owner")
              ? "owner"
              : principalId.includes("viewer")
                ? "viewer"
                : principalId.includes("host")
                  ? "host"
                  : "member";
            return {
              results: [
                { id: principalId, tenant_id: "t1", role },
                { id: principalId, tenant_id: "tenant-A", role },
              ],
            };
          }
          return { results: [] };
        }),
        run: vi.fn(async () => ({ meta: { changes: 1 } })),
      };
      return stmt;
    }),
  } as any;
}

function testPublicJwk(): string | undefined {
  // Tokens in this suite are signed with the test RSA key above; the Gateway
  // verifies legacy JWTs against OAUTH_PUBLIC_JWK when provided (tests/dev).
  const raw = process.env.OAUTH_PRIVATE_KEY;
  if (!raw) return undefined;
  const { kty, n, e, kid, alg, use } = JSON.parse(raw);
  return JSON.stringify({ kty, n, e, kid, alg, use });
}

function createMockEnv(overrides: Record<string, unknown> = {}) {
  return {
    DB: createMockDb(),
    CONNECTOR: { fetch: vi.fn(() => new Response("connector ok")) },
    MCP_CONNECTOR: { fetch: vi.fn(() => new Response("mcp connector ok")) },
    CONNECTOR_SYNC: { fetch: vi.fn(() => new Response("connector-sync ok")) },
    PIPELINE: { fetch: vi.fn(() => new Response("pipeline ok")) },
    INTELLIGENCE: { fetch: vi.fn(() => new Response("intelligence ok")) },
    KNOWLEDGE: { fetch: vi.fn(() => new Response("knowledge ok")) },
    BFF: { fetch: vi.fn(() => new Response("bff ok")) },
    ADMIN: { fetch: mockAdminFetch },
    BILLING: { fetch: mockBillingFetch },
    TENANTS: { fetch: mockTenantsFetch },
    HUB_CONTROLLER: { fetch: vi.fn(() => new Response("hub ok")) },
    RATE_LIMITS: {
      get: vi.fn(() => Promise.resolve("0")),
      put: vi.fn(() => Promise.resolve()),
    },
    TENANT_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
    SESSIONS: {
      get: vi.fn(() => Promise.resolve(null)),
      put: vi.fn(() => Promise.resolve()),
    },
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-role-key",
    ALLOWED_ORIGINS: "https://spineworkspace.com,http://localhost:5173",
    OAUTH_PRIVATE_KEY: process.env.OAUTH_PRIVATE_KEY,
    OAUTH_PUBLIC_JWK: testPublicJwk(),
    ...overrides,
  } as any;
}

function createMockCtx(overrides: Record<string, unknown> = {}): ExecutionContext {
  return { waitUntil: vi.fn(), passThroughOnException: vi.fn(), ...overrides } as any;
}

function createMockKv(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    get: vi.fn(async (key: string) => (store.has(key) ? store.get(key)! : null)),
    list: vi.fn(async ({ prefix }: { prefix?: string } = {}) => ({
      keys: Array.from(store.keys())
        .filter((key) => (prefix ? key.startsWith(prefix) : true))
        .map((name) => ({ name })),
    })),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    _store: store,
  };
}

function signWebhook(secret: string, body: string, prefix?: string): string {
  const digest = createHmac("sha256", secret).update(body).digest("hex");
  return prefix ? `${prefix}${digest}` : digest;
}

async function fetchViaWebhookIngress(request: Request, ingressEnv: Record<string, unknown>) {
  const moduleUrl = new URL("../../webhook-ingress/src/index.ts", import.meta.url).href;
  const { default: ingress } = await import(moduleUrl);
  return ingress.fetch(request, ingressEnv as any);
}

// Stub global fetch so Supabase auth verification can be mocked
const originalFetch = globalThis.fetch;
function mockSupabaseAuth(
  user: { id: string; email?: string } | null,
  profile: { tenant_id?: string; role?: string } | null = null
) {
  currentMockUser = user;
  currentMockProfile = profile;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/auth/v1/user")) {
      if (!user) return new Response("Unauthorized", { status: 401 });
      return new Response(JSON.stringify(user), { status: 200 });
    }
    if (url.includes("/rest/v1/profiles")) {
      return new Response(JSON.stringify(profile ? [profile] : []), { status: 200 });
    }
    return originalFetch(input as any);
  }) as any;
}

// =============================================================================
// TESTS
// =============================================================================

describe("Gateway", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    globalThis.fetch = originalFetch;
    currentMockUser = null;
    currentMockProfile = null;
  });

  describe("workspace sync inspection", () => {
    it("rejects a member who supplies administrator headers", async () => {
      const sync = { fetch: vi.fn() };
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/integrations/sync-status", {
          headers: {
            authorization: `Bearer ${validToken}`,
            "x-user-role": "admin",
            "x-actor-access": "admin",
          },
        }),
        createMockEnv({ CONNECTOR_SYNC: sync }),
        createMockCtx()
      );
      expect(response.status).toBe(403);
      expect(sync.fetch).not.toHaveBeenCalled();
    });
  });

  describe("governed connection reads", () => {
    it("routes an authenticated tenant read to MarketplaceInstallation", async () => {
      const marketplace = { fetch: vi.fn(async (_request: Request) => Response.json({ data: [], total: 0 })) };
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/marketplace/connections", {
          headers: { authorization: `Bearer ${validToken}`, "x-user-role": "admin" },
        }),
        createMockEnv({ MARKETPLACE_INSTALLATION: marketplace }),
        createMockCtx()
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: [], total: 0 });
      expect(marketplace.fetch).toHaveBeenCalledOnce();
      const forwarded = marketplace.fetch.mock.calls[0]?.[0] as Request;
      expect(new URL(forwarded.url).pathname).toBe("/api/v1/marketplace/connections");
      expect(forwarded.headers.get("x-tenant-id")).toBe("t1");
      expect(forwarded.headers.get("x-user-id")).toBe("user-1");
      expect(forwarded.headers.get("x-user-role")).toBe("member");
    });

    it("fails closed when the MarketplaceInstallation binding is absent", async () => {
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/marketplace/connections", {
          headers: { authorization: `Bearer ${validToken}` },
        }),
        createMockEnv(),
        createMockCtx()
      );
      expect(response.status).toBe(503);
    });
  });

  describe("trusted capability actor", () => {
    it("rejects a forged x-user-id that does not match the session principal", async () => {
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/workbench/actor", {
          headers: {
            authorization: `Bearer ${validToken}`,
            "x-user-id": "forged-user",
          },
        }),
        createMockEnv(),
        createMockCtx()
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: "Principal mismatch",
        code: "PRINCIPAL_MISMATCH",
      });
    });

    it("refuses to invent workspace scope from session or browser headers", async () => {
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/workbench/actor", {
          headers: {
            authorization: `Bearer ${validToken}`,
            "x-user-role": "Admin",
            "x-actor-roles": "Admin",
            "x-workspace-id": "forged-workspace",
          },
        }),
        createMockEnv(),
        createMockCtx()
      );
      expect(response.status).toBe(409);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ code: "WORKSPACE_UNRESOLVED" });
    });

    it("strips client trust headers and stamps x-actor-access from the verified member role", async () => {
      const env = createMockEnv({ DB: createMockDb({ id: "workspace-t1", tenantId: "t1" }) });
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/intelligence/ping", {
          headers: {
            authorization: `Bearer ${validToken}`,
            "x-actor-access": "admin",
            "x-actor-roles": "Admin",
            "x-actor-permissions": "*",
            "x-service-secret": "forged",
            "x-iw-gateway-auth": "forged",
            "x-iw-gateway-assertion": "forged",
            "x-iw-context-assertion": "forged",
            "cf-worker": "forged",
          },
        }),
        env,
        createMockCtx()
      );
      expect(response.status).toBe(200);
      const forwarded = env.INTELLIGENCE.fetch.mock.calls[0][0] as Request;
      expect(forwarded.headers.get("x-actor-access")).toBe("operate");
      expect(forwarded.headers.get("x-user-role")).toBe("member");
      expect(forwarded.headers.get("x-actor-roles")).toBeNull();
      expect(forwarded.headers.get("x-actor-permissions")).toBeNull();
      expect(forwarded.headers.get("x-service-secret")).toBeNull();
      expect(forwarded.headers.get("x-iw-gateway-auth")).toBeNull();
      expect(forwarded.headers.get("x-iw-gateway-assertion")).toBeNull();
      expect(forwarded.headers.get("x-iw-context-assertion")).toBeNull();
      expect(forwarded.headers.get("cf-worker")).toBeNull();
      expect(forwarded.headers.get("x-workspace-id")).toBeNull();
    });

    it("preserves the tenant owner alias and bearer while removing a caller's internal assertion", async () => {
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/tenants/v1/tenants/t1/workspaces", {
          headers: {
            authorization: `Bearer ${validToken}`,
            "x-iw-gateway-assertion": "caller-supplied-internal-assertion",
          },
        }),
        createMockEnv(),
        createMockCtx()
      );
      expect(response.status).toBe(200);
      expect(mockTenantsFetch).toHaveBeenCalledOnce();
      const forwarded = mockTenantsFetch.mock.calls[0]?.[0];
      expect(forwarded).toBeInstanceOf(Request);
      expect(new URL(forwarded!.url).pathname).toBe("/v1/tenants/t1/workspaces");
      expect(forwarded!.headers.get("authorization")).toBe(`Bearer ${validToken}`);
      expect(forwarded!.headers.get("x-tenant-id")).toBe("t1");
      expect(forwarded!.headers.get("x-iw-gateway-assertion")).toBeNull();
    });

    it("stamps admin access for a verified owner even when the client claims less", async () => {
      const ownerToken = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://app.spineworkspace.com",
          sub: "owner-1",
          tenant_id: "t1",
          role: "owner",
          scope: "mcp:tools",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );
      const env = createMockEnv({ DB: createMockDb({ id: "workspace-t1", tenantId: "t1" }) });
      await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/intelligence/ping", {
          headers: { authorization: `Bearer ${ownerToken}`, "x-actor-access": "read" },
        }),
        env,
        createMockCtx()
      );
      const forwarded = env.INTELLIGENCE.fetch.mock.calls[0][0] as Request;
      expect(forwarded.headers.get("x-actor-access")).toBe("admin");
    });

    it("discovery navigation follows the verified role, not a client x-actor-access header", async () => {
      const ownerToken = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://app.spineworkspace.com",
          sub: "owner-1",
          tenant_id: "t1",
          role: "owner",
          scope: "mcp:tools",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );
      const viewerToken = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://app.spineworkspace.com",
          sub: "viewer-1",
          tenant_id: "t1",
          role: "viewer",
          scope: "mcp:tools",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );
      const discover = async (token: string, headers: Record<string, string> = {}) => {
        const response = await gateway.fetch(
          new Request("https://gateway.spineworkspace.com/api/v1/workspace/discovery", {
            headers: { authorization: `Bearer ${token}`, ...headers },
          }),
          // Discovery resolves the workspace scope from the session (profile
          // team/org, else the tenant's primary workspace) and echoes it in
          // the envelope; the fixture needs that primary workspace row.
          createMockEnv({ DB: createMockDb({ id: "ws-t1", tenantId: "t1" }) }),
          createMockCtx()
        );
        expect(response.status).toBe(200);
        type Nav = Array<{ items: Array<{ visibility?: string; reasonDisabled?: string }> }>;
        const body = (await response.json()) as {
          navigation?: Nav;
          workspaceId?: string;
          data?: { navigation: Nav };
        };
        expect(body.workspaceId).toBe("ws-t1");
        const navigation = body.navigation ?? body.data?.navigation ?? [];
        return navigation.flatMap((section) => section.items);
      };
      const ownerItems = await discover(ownerToken);
      expect(ownerItems.length).toBeGreaterThan(0);
      expect(ownerItems.filter((item) => item.visibility === "disabled")).toHaveLength(0);

      const spoofedViewerItems = await discover(viewerToken, { "x-actor-access": "admin" });
      const disabled = spoofedViewerItems.filter((item) => item.visibility === "disabled");
      expect(disabled.length).toBeGreaterThan(0);
      expect(
        disabled.every(
          (item) =>
            item.reasonDisabled !== "Your access level could not be established for this workspace."
        )
      ).toBe(true);
    });

    it("answers GET /api/v1/continuity in the Gateway instead of forwarding to a 404", async () => {
      const continuity = { fetch: vi.fn(() => new Response("not found", { status: 404 })) };
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/continuity", {
          headers: { authorization: `Bearer ${validToken}` },
        }),
        createMockEnv({ CONTINUITY: continuity }),
        createMockCtx()
      );
      expect(continuity.fetch).not.toHaveBeenCalled();
      const body = (await response.json()) as { contract: string; tenant_id: string };
      expect(body.contract).toBe("continuity-status.v1");
      expect(body.tenant_id).toBe("t1");
    });

    it("rejects an unauthenticated actor request", async () => {
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/workbench/actor"),
        createMockEnv(),
        createMockCtx()
      );
      expect(response.status).toBe(401);
    });

    it("rejects a host principal at the human capability boundary", async () => {
      const token = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://app.spineworkspace.com",
          sub: "host-1",
          tenant_id: "t1",
          role: "Host",
          scope: "mcp:tools",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/workbench/actor", {
          headers: { authorization: `Bearer ${token}` },
        }),
        createMockEnv(),
        createMockCtx()
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: "human_session_required" });
    });
  });

  describe("outer adaptive projection boundary", () => {
    const INTERNAL_ONLY_PROJECTIONS = new Set(internalOnlyProjectionIds());
    function projectionEnv(hostname: string, authorityOverrides: Record<string, unknown> = {}) {
      const projectionId = HOST_TO_PROJECTION[hostname.split(".")[0]] ?? "sales";
      const manifest = getProjection(projectionId);
      let spineReads = 0;
      let projectionPhase = false;
      const projectionDatabase = () => {
        const record = () => {
          if (projectionPhase) spineReads += 1;
        };
        const statement = {
          bind: () => statement,
          first: async () => null,
          all: async () => ({ results: [] }),
          run: async () => ({ success: true }),
        };
        return {
          query: () => {
            record();
            return Promise.resolve([]);
          },
          prepare: (sql: string) => {
            if (sql.includes("tenant_users")) {
              return {
                ...statement,
                bind: () => ({
                  ...statement,
                  first: async () => ({ id: "user-1", tenant_id: "t1", role: "member" }),
                  all: async () => ({ results: [{ id: "user-1", tenant_id: "t1", role: "member" }] }),
                }),
                first: async () => ({ id: "user-1", tenant_id: "t1", role: "member" }),
                all: async () => ({ results: [{ id: "user-1", tenant_id: "t1", role: "member" }] }),
              };
            }
            if (sql.includes("SELECT id FROM workspaces WHERE tenant_id")) {
              return {
                ...statement,
                bind: () => ({ ...statement, first: async () => ({ id: "ws-t1" }) }),
                first: async () => ({ id: "ws-t1" }),
              };
            }
            record();
            return statement;
          },
          batch: async () => {
            record();
            return [];
          },
          exec: async () => {
            record();
            return { count: 0, duration: 0 };
          },
        };
      };
      const authority = {
        roleIds: [...manifest.roleRules],
        departmentIds: [projectionId],
        industryId: null,
        policySnapshotId: "policy-live",
        activeEntityId: null,
        activeWorkId: null,
        permissions: ["common:read", "work:read", "context:read"],
        entitlements: [`${projectionId}-workbench`],
        effectiveCapabilities: ["*"],
        fieldPolicy: { allowedFieldIds: ["*"], deniedFieldIds: [] },
        contextLimits: {
          maxEntities: 100,
          maxRelationships: 500,
          relationshipDepth: 2,
          maxFields: 50,
          maxContextBytes: 262_144,
        },
        interaction: {
          materialSignal: false,
          pendingProposalId: null,
          canApprovePendingProposal: false,
        },
        executableBindings: [],
        ...authorityOverrides,
      };
      const env = createMockEnv({
        ALLOWED_ORIGINS: `https://${hostname}`,
        DB: projectionDatabase(),
        CANONICAL_SPINE_DB: projectionDatabase(),
        PROJECTION_AUTHORITY: {
          fetch: vi.fn(async () => {
            projectionPhase = true;
            return Response.json(authority);
          }),
        },
        PROJECTION_AUDIENCE: {
          fetch: vi.fn(async () => {
            projectionPhase = true;
            return Response.json({ hostname });
          }),
        },
      });
      return { env, manifest, spineReads: () => spineReads };
    }

    async function outerRequest(
      path: string,
      hostname: string,
      env: any,
      ctx: ExecutionContext = createMockCtx()
    ) {
      return gateway.fetch(
        new Request(`https://gateway.spineworkspace.com${path}`, {
          headers: { Authorization: `Bearer ${validToken}`, Origin: `https://${hostname}` },
        }),
        env,
        ctx
      );
    }

    it.each(Object.entries(HOST_TO_PROJECTION))(
      "resolves real %s through the outer Gateway",
      async (subdomain, projectionId) => {
        const hostname = `${subdomain}.spineworkspace.com`;
        const { env, manifest } = projectionEnv(hostname);
        const response = await outerRequest(
          `/api/v1/projections/profile?view=${manifest.views[0].path}`,
          hostname,
          env
        );
        if (INTERNAL_ONLY_PROJECTIONS.has(projectionId)) {
          // Internal-company host: never resolves for a customer tenant (no INTERNAL_COMPANY_TENANT_IDS).
          expect(response.status).toBe(403);
          await expect(response.json()).resolves.toEqual({ error: "DOMAIN_NOT_PERMITTED" });
          return;
        }
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({
          profile: { status: "configured", projectionId },
        });
      }
    );

    it.each([
      ["malformed host", "bad..spineworkspace.com", {}, 404],
      ["unknown host (request for an unknown domain)", "unknown.spineworkspace.com", {}, 403],
      ["malformed nested authority", "sales.spineworkspace.com", { fieldPolicy: {} }, 503],
      ["authority identity override", "sales.spineworkspace.com", { tenantId: "attacker" }, 503],
      [
        "authority hostname override",
        "sales.spineworkspace.com",
        { hostname: "founder.spineworkspace.com" },
        503,
      ],
      ["forbidden view", "sales.spineworkspace.com", { roleIds: ["support"] }, 403],
    ])("rejects %s with zero Spine reads", async (_label, hostname, overrides, status) => {
      const tracker = projectionEnv(hostname as string, overrides as Record<string, unknown>);
      const response = await outerRequest(
        "/api/v1/projections/compose/sales?view=pipeline",
        hostname as string,
        tracker.env
      );
      expect(response.status).toBe(status);
      expect(tracker.spineReads()).toBe(0);
    });

    it("fails closed when PROJECTION_AUTHORITY is missing", async () => {
      const tracker = projectionEnv("sales.spineworkspace.com");
      delete tracker.env.PROJECTION_AUTHORITY;
      const response = await outerRequest(
        "/api/v1/projections/compose/sales?view=pipeline",
        "sales.spineworkspace.com",
        tracker.env
      );
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: "PROJECTION_AUTHORITY_UNAVAILABLE" });
      expect(tracker.spineReads()).toBe(0);
    });

    it("fails closed when PROJECTION_AUDIENCE is missing", async () => {
      const tracker = projectionEnv("sales.spineworkspace.com");
      delete tracker.env.PROJECTION_AUDIENCE;
      const response = await outerRequest(
        "/api/v1/projections/compose/sales?view=pipeline",
        "sales.spineworkspace.com",
        tracker.env
      );
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({ error: "PROJECTION_AUTHORITY_UNAVAILABLE" });
      expect(tracker.spineReads()).toBe(0);
    });

    it("uses in-process resolvers on test when service bindings are broken", async () => {
      const tracker = projectionEnv("sales.spineworkspace.com");
      tracker.env.ENVIRONMENT = "test";
      // Inline resolvers consult runtime membership instead of the remote
      // authority fixture. Supply that membership so this tests transport
      // fallback rather than a missing-principal denial.
      const prepare = tracker.env.DB.prepare;
      tracker.env.DB.prepare = (sql: string) => {
        if (sql.startsWith("SELECT role, metadata FROM tenant_users")) {
          return { bind: () => ({ first: async () => ({ role: "owner", metadata: JSON.stringify({ work_profile: { role: "sales-rep" } }) }) }) };
        }
        return prepare(sql);
      };
      tracker.env.PROJECTION_AUTHORITY = {
        fetch: vi.fn(async () => {
          throw new Error("service-registry loopback unavailable");
        }),
      };
      tracker.env.PROJECTION_AUDIENCE = {
        fetch: vi.fn(async () => {
          throw new Error("service-registry loopback unavailable");
        }),
      };
      const response = await outerRequest(
        "/api/v1/projections/compose/sales?view=pipeline",
        "sales.spineworkspace.com",
        tracker.env
      );
      const body = (await response.json()) as { error?: string };
      expect(body.error).not.toBe("PROJECTION_AUTHORITY_UNAVAILABLE");
      expect(response.status).not.toBe(503);
      expect(tracker.env.PROJECTION_AUTHORITY.fetch).not.toHaveBeenCalled();
      expect(tracker.env.PROJECTION_AUDIENCE.fetch).not.toHaveBeenCalled();
    });

    it("uses ctx.exports loopback when env self-binding fetch fails", async () => {
      const tracker = projectionEnv("sales.spineworkspace.com");
      const loopbackAuthority = tracker.env.PROJECTION_AUTHORITY;
      const loopbackAudience = tracker.env.PROJECTION_AUDIENCE;
      tracker.env.PROJECTION_AUTHORITY = {
        fetch: vi.fn(async () => {
          throw new Error("service-registry loopback unavailable");
        }),
      };
      tracker.env.PROJECTION_AUDIENCE = {
        fetch: vi.fn(async () => {
          throw new Error("service-registry loopback unavailable");
        }),
      };
      const response = await outerRequest(
        "/api/v1/projections/compose/sales?view=pipeline",
        "sales.spineworkspace.com",
        tracker.env,
        createMockCtx({
          exports: {
            AuthorityResolver: loopbackAuthority,
            AudienceResolver: loopbackAudience,
          },
        })
      );
      expect(response.status).toBe(200);
      expect(tracker.env.PROJECTION_AUTHORITY.fetch).not.toHaveBeenCalled();
    });

    it("counts every configured projection Spine database access operation", async () => {
      const tracker = projectionEnv("sales.spineworkspace.com");
      await tracker.env.PROJECTION_AUTHORITY.fetch();
      tracker.env.DB.query("SELECT 1");
      tracker.env.DB.prepare("SELECT 1");
      await tracker.env.DB.batch([]);
      await tracker.env.DB.exec("SELECT 1");
      tracker.env.CANONICAL_SPINE_DB.query("SELECT 1");
      tracker.env.CANONICAL_SPINE_DB.prepare("SELECT 1");
      await tracker.env.CANONICAL_SPINE_DB.batch([]);
      await tracker.env.CANONICAL_SPINE_DB.exec("SELECT 1");
      expect(tracker.spineReads()).toBe(8);
    });

    it("rejects unconfigured governance through the outer Gateway before Spine reads", async () => {
      const tracker = projectionEnv("unknown.spineworkspace.com");
      const response = await outerRequest(
        "/api/v1/projections/governance/board?view=pipeline",
        "unknown.spineworkspace.com",
        tracker.env
      );
      expect(response.status).toBe(403);
      expect(tracker.spineReads()).toBe(0);
    });
  });

  // ─── CORS ─────────────────────────────────────────────────
  describe("CORS preflight", () => {
    it("should return correct headers on OPTIONS", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        method: "OPTIONS",
        headers: { Origin: "https://spineworkspace.com" },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://spineworkspace.com");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
      expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
    });
  });

  // ─── Public Connector Catalog ────────────────────────────
  describe("Public connector catalog", () => {
    it("carries CORS headers on the actual GET response, not just the preflight", async () => {
      // Regression: this route bypasses the auth gate entirely (onboarding runs
      // before a session exists), and previously returned before any
      // Access-Control-Allow-Origin header was set. The preflight OPTIONS
      // succeeded, but the browser then blocked the real GET response —
      // surfacing to users as "Unable to load connectors" in onboarding.
      const db = { prepare: vi.fn(() => ({ bind: () => ({ first: async () => null }) })) } as any;
      const env = createMockEnv({ DB: db });
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connectors/catalog", {
        headers: { Origin: "https://spineworkspace.com" },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://spineworkspace.com");
      expect(res.headers.get("Access-Control-Allow-Credentials")).toBe("true");
    });

    it("serves the canonical connector catalog without calling Nango", async () => {
      // The catalog is composed from @spineworkspace/connectors — the canonical
      // 65+ connector list — not Nango's provider API. Even with a Secrets
      // Store NANGO_SECRET_KEY binding present, the catalog path must not
      // depend on Nango (whose outages/401s previously degraded production to
      // a 3-connector AI-only fallback).
      const db = { prepare: vi.fn(() => ({ bind: () => ({ first: async () => null }) })) } as any;
      const env = createMockEnv({
        DB: db,
        NANGO_SECRET_KEY: { get: async () => "store-secret" },
      });
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("{}", { status: 200 }));
      try {
        const req = new Request("https://gateway.spineworkspace.com/api/v1/connectors/catalog", {
          headers: { Origin: "https://spineworkspace.com" },
        });

        const res = await gateway.fetch(req, env, createMockCtx());
        const body = (await res.json()) as any;

        expect(res.status).toBe(200);
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(body.source).toBe("spineworkspace-connectors");
        expect(body.connectors.length).toBeGreaterThan(3);
        expect(body.provisioning).toEqual({
          version: "connector-provisioning.v1",
          implementationScope: "platform",
          registered: body.catalogSize,
          complete: true,
          supportedBindingSubjects: ["user", "organization"],
        });
        expect(
          body.connectors.every(
            (connector: any) =>
              connector.provisioning?.resourceId === `connector:${connector.id}` &&
              connector.provisioning?.implementationScope === "platform" &&
              ["managed", "host_managed", "hubspot_authority"].includes(
                connector.provisioning?.provisioningPlane
              ) &&
              connector.provisioning?.supportedBindingSubjects?.join(",") ===
                "user,organization"
          )
        ).toBe(true);
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it("keeps AI model connectors visible even when Nango has a same-id, non-popular entry and 40+ popular ones", async () => {
      // Regression: the AI providers were force-pushed only `if (!entries.some(id))`.
      // Nango independently defines "anthropic"/"openai" (not tagged "popular"), so the
      // dedup check treated them as already present and skipped forcing popularity —
      // the real Nango entries then lost the popular-first sort to 40+ other popular
      // providers and fell off the capped catalog. Onboarding's "AI Chats" flow showed
      // no AI connectors at all ("schema ai missing").
      const db = { prepare: vi.fn(() => ({ bind: () => ({ first: async () => null }) })) } as any;
      const env = createMockEnv({ DB: db, NANGO_SECRET_KEY: "" });
      const popularFillers = Array.from({ length: 45 }, (_, i) => ({
        name: `filler-${i}`,
        display_name: `Filler ${i}`,
        categories: ["popular", "communication"],
        auth_mode: "OAUTH2",
      }));
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            data: [
              ...popularFillers,
              {
                name: "anthropic",
                display_name: "Anthropic",
                categories: ["communication"],
                auth_mode: "API_KEY",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
      try {
        const req = new Request("https://gateway.spineworkspace.com/api/v1/connectors/catalog", {
          headers: { Origin: "https://spineworkspace.com" },
        });
        const res = await gateway.fetch(req, env, createMockCtx());
        const body = (await res.json()) as any;
        const ids = body.connectors.map((c: any) => c.id);

        expect(ids).toEqual(
          expect.arrayContaining(["openai", "anthropic", "cohere", "perplexity", "kimi"])
        );
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  // ─── Public Platform API catalogue ─────────────────────────
  describe("Public Platform API catalogue", () => {
    it("exposes public packages and Gateway service contracts without internal Worker details", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/platform/services", {
        headers: { Origin: "https://another-frontend.example" },
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(body.version).toBe("spineworkspace-platform-catalog.v1");
      expect(body.services).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: "gateway", access: "gateway_only" })])
      );
      expect(JSON.stringify(body)).not.toContain("spineworkspace-connector");
      expect(JSON.stringify(body)).not.toContain("service binding");
      expect(env.MCP_CONNECTOR.fetch).not.toHaveBeenCalled();
    });

    it("publishes an OpenAPI description and permits cross-origin discovery preflight", async () => {
      const env = createMockEnv();
      const options = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/platform/openapi.json", {
          method: "OPTIONS",
          headers: { Origin: "https://another-frontend.example" },
        }),
        env,
        createMockCtx()
      );
      const response = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/api/v1/platform/openapi.json"),
        env,
        createMockCtx()
      );
      const spec = (await response.json()) as any;

      expect(options.status).toBe(204);
      expect(options.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(spec.openapi).toBe("3.1.0");
      expect(spec.paths["/api/v1/workbench/capability-plans/{planId}/approve"].post).toBeDefined();
      expect(
        spec.paths["/api/v1/workbench/capability-plans/{planId}/approve"].post.parameters
      ).toEqual([expect.objectContaining({ name: "planId", in: "path", required: true })]);
      expect(spec.paths["/api/v1/platform/packages"].get.security).toEqual([]);
      expect(spec.servers).toEqual([{ url: "https://gateway.spineworkspace.com" }]);
    });
  });

  // ─── Health ───────────────────────────────────────────────
  describe("Health check", () => {
    it("should return ok on /health", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/health");

      const res = await gateway.fetch(req, env, createMockCtx());
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body.status).toBe("ok");
      expect(body.service).toBe("gateway");
    });
  });

  // ─── Auth ─────────────────────────────────────────────────
  describe("Authentication", () => {
    it("should reject requests without Authorization header", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list");

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(401);
    });

    it("should reject MCP tool discovery (/tools) without JWT on main domain", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/tools");

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(401);
    });

    it("rejects forged identity headers on a main-domain IW-Spine-Network request", async () => {
      const env = createMockEnv({ GATEWAY_CONNECTOR_AUTH_SECRET: "test-bridge-secret" });
      const req = new Request("https://gateway.spineworkspace.com/api/v1/spine-network/resolve", {
        method: "POST",
        headers: {
          Authorization: "Bearer not-a-valid-token",
          "x-tenant-id": "tenant-attacker",
          "x-user-id": "user-attacker",
          "x-user-role": "Admin",
          "cf-worker": "spineworkspace-gateway",
        },
        body: JSON.stringify({ event: {} }),
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(401);
      expect(env.MCP_CONNECTOR.fetch).not.toHaveBeenCalled();
    });

    it("derives IW-Spine-Network identity from the verified application JWT", async () => {
      const env = createMockEnv({ GATEWAY_CONNECTOR_AUTH_SECRET: "test-bridge-secret" });
      const req = new Request("https://gateway.spineworkspace.com/api/v1/spine-network/resolve", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validToken}`,
          "x-tenant-id": "tenant-attacker",
          "x-user-id": "user-attacker",
          "x-user-role": "Admin",
        },
        body: JSON.stringify({ event: {} }),
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(200);
      const forwarded = env.MCP_CONNECTOR.fetch.mock.calls[0]?.[0] as Request;
      expect(forwarded.headers.get("x-tenant-id")).toBe("t1");
      expect(forwarded.headers.get("x-user-id")).toBe("user-1");
      expect(forwarded.headers.get("x-user-role")).toBe("member");
      expect(forwarded.headers.get("x-iw-gateway-auth")).toBe("test-bridge-secret");
      expect(new URL(forwarded.url).pathname).toBe("/v1/continuity-bridge/resolve");
      expect(await forwarded.json()).toEqual({ event: {} });
    });

    it("keeps the raw main-domain invoke seam unavailable to browsers", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/invoke", {
        method: "POST",
        headers: { Authorization: `Bearer ${validToken}` },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(410);
      expect(env.CONNECTOR.fetch).not.toHaveBeenCalled();
    });

    it("should reject invalid JWT tokens", async () => {
      mockSupabaseAuth(null);
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: { Authorization: "Bearer invalid-token" },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(401);
    });

    it("should allow public contact submissions without JWT", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/public/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Prospect",
          email: "prospect@test.com",
          message: "Interested in a demo",
        }),
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(200);
      expect(mockAdminFetch).toHaveBeenCalledTimes(1);
      const forwardedRequest = mockAdminFetch.mock.calls[0]?.[0] as Request;
      expect(forwardedRequest.url).toContain("/v1/public/contact");
    });

    // ── Route-scoped public-form CORS (website origins, no credentials) ──────
    // The marketing website may call ONLY the two public form routes, without
    // credentials. App origins keep their credentialed grant on every route.
    const FORM_ENV = {
      ALLOWED_ORIGINS: "https://app.spineworkspace.com,http://localhost:5173",
      PUBLIC_FORM_ORIGINS: "https://spineworkspace.com,https://www.spineworkspace.com",
    };

    it.each([
      ["/api/v1/public/contact", "https://spineworkspace.com"],
      ["/api/v1/public/newsletter", "https://spineworkspace.com"],
      ["/api/v1/public/contact", "https://www.spineworkspace.com"],
    ])(
      "grants a website origin credential-less CORS on the POST form route %s (origin %s)",
      async (path, origin) => {
        const env = createMockEnv(FORM_ENV);
        const req = new Request(`https://gateway.spineworkspace.com${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin },
          body: JSON.stringify({ email: "p@test.com", message: "hi" }),
        });

        const res = await gateway.fetch(req, env, createMockCtx());

        expect(res.status).toBe(200);
        expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
        expect(res.headers.get("Vary")).toBe("Origin");
        expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
      }
    );

    it.each(["/api/v1/public/contact", "/api/v1/public/newsletter"])(
      "answers the website OPTIONS preflight on %s with no credentials",
      async (path) => {
        const env = createMockEnv(FORM_ENV);
        const req = new Request(`https://gateway.spineworkspace.com${path}`, {
          method: "OPTIONS",
          headers: {
            Origin: "https://spineworkspace.com",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
          },
        });

        const res = await gateway.fetch(req, env, createMockCtx());

        expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://spineworkspace.com");
        expect(res.headers.get("Vary")).toBe("Origin");
        expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
        expect(res.headers.get("Access-Control-Allow-Methods")).toContain("OPTIONS");
        expect(res.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type");
        expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
        expect(mockAdminFetch).not.toHaveBeenCalled();
      }
    );

    it("gives a website origin NO CORS allowance on a non-form route", async () => {
      const env = createMockEnv(FORM_ENV);
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        method: "OPTIONS",
        headers: {
          Origin: "https://spineworkspace.com",
          "Access-Control-Request-Method": "GET",
        },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    });

    it("leaves an app origin on a form route credentialed (unchanged behaviour)", async () => {
      const env = createMockEnv(FORM_ENV);
      const req = new Request("https://gateway.spineworkspace.com/api/v1/public/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://app.spineworkspace.com" },
        body: JSON.stringify({ email: "p@test.com", message: "hi" }),
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.spineworkspace.com");
      expect(res.headers.get("Access-Control-Allow-Credentials")).toBe("true");
      expect(res.headers.get("Vary")).toBe("Origin");
    });

    it.each([
      "https://evil.com",
      "http://spineworkspace.com",
      "https://evil-spineworkspace.com",
      "https://spineworkspace.com.evil.com",
    ])("gives an unknown / near-miss origin %s nothing on a form route POST", async (origin) => {
      const env = createMockEnv(FORM_ENV);
      const req = new Request("https://gateway.spineworkspace.com/api/v1/public/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ email: "p@test.com", message: "hi" }),
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(200); // the route itself was always open to non-browser clients
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    });

    it("should reject users without tenant context", async () => {
      mockSupabaseAuth({ id: "user-1" }, { role: "member" } as any);
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: { Authorization: `Bearer ${tokenNoTenant}` },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(403);
      const body = (await res.json()) as any;
      expect(body.error).toContain("tenant");
    });

    it("should accept valid JWT with tenant_id", async () => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "tenant-1", role: "member" });
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: { Authorization: `Bearer ${validToken}` },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      // Should route to connector successfully (not 401/403)
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    });

    it("derives Workbench capability context from the verified JWT before resolving tool actions", async () => {
      const db = {
        prepare: (sql: string) => ({
          bind: (...args: unknown[]) => ({
            first: async () => {
              if (sql.includes("FROM tenant_users")) return { tenant_id: "t1", role: "member" };
              if (sql.includes("FROM workspaces")) {
                return args[0] === "t1" ? { id: "workspace-t1" } : null;
              }
              if (sql.includes("FROM active_work_context")) {
                return {
                  context_id: "work:sales",
                  route: "/app/work/sales",
                  view_id: "sales-workbench",
                  entity_type: null,
                  entity_id: null,
                  event_id: "evt-workbench",
                  expires_at: new Date(Date.now() + 60_000).toISOString(),
                  metadata: "{}",
                };
              }
              return null;
            },
            all: async () => {
              if (sql.includes("FROM tenant_users")) {
                return { results: [{ id: "user-1", tenant_id: "t1", role: "member" }] };
              }
              if (sql.includes("FROM tenant_integrations")) {
                return {
                  results: [
                    {
                      provider_config_key: "slack",
                      nango_connection_id: "t1:slack",
                      status: "active",
                      metadata: "{}",
                    },
                  ],
                };
              }
              return { results: [] };
            },
            run: async () => ({ meta: { changes: 1 } }),
          }),
        }),
      } as any;
      const env = createMockEnv({ DB: db, NANGO_SECRET_KEY: "nango-secret" });
      const req = new Request(
        "https://gateway.spineworkspace.com/api/v1/workbench/capabilities/resolve",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${validToken}` },
        }
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body.capabilities).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: "slack.message.send" })])
      );
      expect(env.CONNECTOR.fetch).not.toHaveBeenCalled();
    });

    it("keeps Connected Ecosystem evidence behind verified Gateway authentication", async () => {
      const db = { prepare: vi.fn() } as any;
      const env = createMockEnv({ DB: db });
      const req = new Request(
        "https://gateway.spineworkspace.com/api/v1/workbench/connected-ecosystem"
      );

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(401);
      expect(db.prepare).not.toHaveBeenCalled();
    });

    it("derives Connected Ecosystem evidence from the verified tenant, not browser runtime fields", async () => {
      const db = {
        prepare: (sql: string) => ({
          bind: (..._args: unknown[]) => ({
            first: async () => {
              if (sql.includes("FROM tenant_users")) return { tenant_id: "t1", role: "member" };
              if (sql.includes("FROM tenant_spine_config")) return null;
              if (sql.includes("FROM active_work_context")) {
                return {
                  context_id: "work:sales",
                  route: "/app/work/sales",
                  view_id: "sales-workbench",
                  entity_type: null,
                  entity_id: null,
                };
              }
              return null;
            },
            all: async () => {
              if (sql.includes("FROM tenant_users")) {
                return { results: [{ id: "user-1", tenant_id: "t1", role: "member" }] };
              }
              if (sql.includes("FROM tenant_integrations")) {
                return {
                  results: [
                    {
                      provider_config_key: "slack",
                      nango_connection_id: "t1:slack-private-connection",
                      status: "active",
                      metadata: "{}",
                    },
                  ],
                };
              }
              return { results: [] };
            },
            run: async () => ({ meta: { changes: 1 } }),
          }),
        }),
      } as any;
      const env = createMockEnv({ DB: db });
      const req = new Request(
        "https://gateway.spineworkspace.com/api/v1/workbench/connected-ecosystem",
        {
          headers: { Authorization: `Bearer ${validToken}` },
        }
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body.routes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ capabilityId: "slack.message.send", provider: "slack" }),
        ])
      );
      expect(body.activeWorkContext).toMatchObject({ state: "active", contextId: "work:sales" });
      expect(JSON.stringify(body)).not.toContain("t1:slack-private-connection");
      expect(env.CONNECTOR.fetch).not.toHaveBeenCalled();
    });

    it("authenticates Connected Ecosystem with genuine Descope session token", async () => {
      const db = {
        prepare: (sql: string) => ({
          bind: (..._args: unknown[]) => ({
            first: async () => {
              if (sql === "SELECT status FROM tenants WHERE id = ?") return { status: "active" };
              if (sql.includes("FROM tenant_users")) {
                return {
                  id: "descope-user-1",
                  principal_id: "descope-user-1",
                  status: "active",
                  tenant_id: "t1",
                  role: "member",
                };
              }
              if (sql.includes("FROM tenant_spine_config")) return null;
              if (sql.includes("FROM active_work_context")) return null;
              return null;
            },
            all: async () => {
              if (sql.includes("FROM tenant_users")) {
                return { results: [{ id: "descope-user-1", tenant_id: "t1", role: "member" }] };
              }
              if (sql.includes("FROM tenant_integrations")) {
                return {
                  results: [
                    {
                      provider_config_key: "github",
                      nango_connection_id: "t1:github-conn",
                      status: "active",
                      metadata: "{}",
                    },
                  ],
                };
              }
              return { results: [] };
            },
            run: async () => ({ meta: { changes: 1 } }),
          }),
        }),
      } as any;
      const env = createMockEnv({
        DB: db,
        AUTH_PROVIDER_PROJECT_ID: "P3KImUawqbaEhUX8Ihoep2ojGTNt",
      });
      const resolveIdentitySpy = vi.spyOn(
        await import("./identity-principal"),
        "resolveIdentityPrincipal"
      ).mockResolvedValueOnce({
        userId: "descope-user-1",
        email: "user@example.com",
        tenantId: "t1",
        membershipTenantIds: ["t1"],
        roles: ["member"],
        needsTenantSelection: false,
        surface: "spineworkspace-web",
      });

      const req = new Request(
        "https://gateway.spineworkspace.com/api/v1/workbench/connected-ecosystem",
        {
          headers: { Authorization: "Bearer descope.valid.session.jwt" },
        }
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.routes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ capabilityId: "repo.pr.read", provider: "github" }),
        ])
      );
      resolveIdentitySpy.mockRestore();
    });

    it("rejects Connected Ecosystem with mock or unsigned token when Descope auth is configured", async () => {
      const env = createMockEnv({
        AUTH_PROVIDER_PROJECT_ID: "P3KImUawqbaEhUX8Ihoep2ojGTNt",
      });
      const req = new Request(
        "https://gateway.spineworkspace.com/api/v1/workbench/connected-ecosystem",
        {
          headers: { Authorization: "Bearer demo.unsigned.token" },
        }
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      expect(res.status).toBe(401);
      const body = (await res.json()) as any;
      expect(body.error).toBe("Invalid identity session token");
    });
  });

  // ─── Tenant isolation ─────────────────────────────────────
  describe("Tenant isolation", () => {
    it("should reject mismatched tenant headers", async () => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "tenant-A", role: "member" });
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: {
          Authorization: `Bearer ${tokenTenantA}`,
          "x-tenant-id": "tenant-B",
        },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(403);
      const body = (await res.json()) as any;
      expect(body.error).toContain("mismatch");
    });

    it("should reject header-only tenant without JWT claim", async () => {
      mockSupabaseAuth({ id: "user-1" }, { role: "member" } as any);
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: {
          Authorization: `Bearer ${tokenNoTenant}`,
          "x-tenant-id": "tenant-fake",
        },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(403);
    });
  });

  // ─── Rate limiting ────────────────────────────────────────
  describe("Rate limiting", () => {
    it.each(["/api/v1/workbench/actor", "/api/v1/connector/list"])("serves concurrent %s reads without writing a shared tenant KV counter", async path => {
      const env = createMockEnv({ ENVIRONMENT: "prod", DB: createMockDb({ id: "workspace-1", tenantId: "t1" }) });
      env.RATE_LIMITS.put.mockImplementation(async (key: string) => {
        if (!key.startsWith("ip:")) throw new Error("KV same-key write limit");
      });
      const responses = await Promise.all(Array.from({ length: 8 }, () => gateway.fetch(
        new Request(`https://gateway.spineworkspace.com${path}`, {
          headers: { authorization: `Bearer ${validToken}` },
        }), env, createMockCtx()
      )));
      expect(responses.map(response => response.status)).toEqual(Array(8).fill(200));
      expect(env.TENANT_RATE_LIMITER.limit).toHaveBeenCalledTimes(8);
      for (const [input] of env.TENANT_RATE_LIMITER.limit.mock.calls) {
        expect(input).toEqual({ key: JSON.stringify(["t1", "user-1"]) });
      }
      expect(env.RATE_LIMITS.put.mock.calls.every(([key]: [string]) => key.startsWith("ip:"))).toBe(true);
    });

    it("denies an exhausted authenticated throttle before dispatch", async () => {
      const env = createMockEnv({ TENANT_RATE_LIMITER: { limit: vi.fn(async () => ({ success: false })) } });
      const response = await gateway.fetch(new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: { authorization: `Bearer ${validToken}` },
      }), env, createMockCtx());
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("60");
      expect(env.CONNECTOR.fetch).not.toHaveBeenCalled();
    });

    it.each([
      undefined,
      { limit: async () => { throw new Error("Unavailable"); } },
      { limit: async () => ({ success: "yes" }) },
    ])("fails closed when the production authenticated throttle is unavailable or invalid", async binding => {
      const env = createMockEnv({ ENVIRONMENT: "prod", TENANT_RATE_LIMITER: binding });
      const response = await gateway.fetch(new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: { authorization: `Bearer ${validToken}` },
      }), env, createMockCtx());
      expect(response.status).toBe(503);
      expect(env.CONNECTOR.fetch).not.toHaveBeenCalled();
    });

    it("never calls the authenticated throttle for an invalid identity", async () => {
      const env = createMockEnv({ ENVIRONMENT: "prod" });
      const response = await gateway.fetch(new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: { authorization: "Bearer invalid-session" },
      }), env, createMockCtx());
      expect(response.status).toBe(401);
      expect(env.TENANT_RATE_LIMITER.limit).not.toHaveBeenCalled();
    });

    it("should rate limit IPs exceeding 100 req/min", async () => {
      const env = createMockEnv();
      (env.RATE_LIMITS.get as any).mockResolvedValue("101");

      const req = new Request("https://gateway.spineworkspace.com/api/v1/connector/list", {
        headers: {
          Authorization: `Bearer ${validToken}`,
          "cf-connecting-ip": "1.2.3.4",
        },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(429);
    });
  });

  // ─── Routing ──────────────────────────────────────────────
  describe("Route dispatching", () => {
    const testRoute = async (path: string, expectedBinding: string) => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "t1", role: "member" });
      const env = createMockEnv({ DB: createMockDb({ id: "workspace-t1", tenantId: "t1" }) });
      const req = new Request(`https://gateway.spineworkspace.com${path}`, {
        headers: { Authorization: `Bearer ${validToken}` },
      });

      await gateway.fetch(req, env, createMockCtx());

      const binding = env[expectedBinding];
      if (binding?.fetch) {
        expect(binding.fetch).toHaveBeenCalled();
      }
    };

    it("routes /api/v1/connector/* to CONNECTOR", () =>
      testRoute("/api/v1/connector/status/hubspot", "CONNECTOR"));
    it("routes /api/v1/pipeline/* to PIPELINE", () =>
      testRoute("/api/v1/pipeline/status", "PIPELINE"));
    it("routes /api/v1/intelligence/* to INTELLIGENCE", () =>
      testRoute("/api/v1/intelligence/signals", "INTELLIGENCE"));
    it("routes /api/v1/knowledge/* to KNOWLEDGE with verified workspace authority", async () => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "t1", role: "member" });
      const env = createMockEnv({
        DB: createMockDb({ id: "workspace-t1", tenantId: "t1" }),
        GATEWAY_CONNECTOR_AUTH_SECRET: "fixture-knowledge-assertion",
      });
      const req = new Request("https://gateway.spineworkspace.com/api/v1/knowledge/search?q=renewal&limit=5", {
        headers: { Authorization: `Bearer ${validToken}` },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(200);
      expect(env.KNOWLEDGE.fetch).toHaveBeenCalledOnce();
      const forwarded = env.KNOWLEDGE.fetch.mock.calls[0][0] as Request;
      expect(new URL(forwarded.url).pathname).toBe("/knowledge/search");
      expect(new URL(forwarded.url).search).toBe("");
      expect(forwarded.method).toBe("POST");
      expect(await forwarded.json()).toEqual({ query: "renewal", top_k: 5 });
      expect(Object.fromEntries(forwarded.headers)).toMatchObject({
        "x-tenant-id": "t1",
        "x-user-id": "user-1",
        "x-workspace-id": "workspace-t1",
        "cf-worker": "spineworkspace-gateway",
        "x-iw-gateway-auth": "fixture-knowledge-assertion",
      });
    });
    it("refuses Knowledge read when the current workspace changed after the Console resolved its viewer", async () => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "t1", role: "member" });
      const env = createMockEnv({
        DB: createMockDb({ id: "workspace-t1", tenantId: "t1" }),
        GATEWAY_CONNECTOR_AUTH_SECRET: "fixture-knowledge-assertion",
      });
      const res = await gateway.fetch(new Request("https://gateway.spineworkspace.com/api/v1/knowledge/search?q=renewal", {
        headers: { Authorization: `Bearer ${validToken}`, "x-expected-workspace-id": "old-workspace" },
      }), env, createMockCtx());
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "workspace_changed" });
      expect(env.KNOWLEDGE.fetch).not.toHaveBeenCalled();
    });
    it("routes /api/v1/workspace/* to BFF", () => testRoute("/api/v1/workspace/state", "BFF"));
    it("routes /stream/* to BFF", () => testRoute("/stream/events", "BFF"));

    it("routes /api/v1/support/* to internal support via admin service", async () => {
      mockSupabaseAuth(
        { id: "user-1", email: "customer@test.com" },
        { tenant_id: "t1", role: "member" }
      );
      const env = createMockEnv();
      const supportToken = await signJWT(
        {
          iss: "https://auth.spineworkspace.com",
          aud: "https://app.spineworkspace.com",
          sub: "user-1",
          email: "customer@test.com",
          tenant_id: "t1",
          role: "member",
          scope: "mcp:tools",
          exp: Math.floor(Date.now() / 1000) + 3600,
        },
        process.env.OAUTH_PRIVATE_KEY
      );
      const req = new Request("https://gateway.spineworkspace.com/api/v1/support/tickets", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${supportToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          subject: "Help",
          description: "Need support",
        }),
      });

      await gateway.fetch(req, env, createMockCtx());

      expect(mockAdminFetch).toHaveBeenCalledTimes(1);
      const forwardedRequest = mockAdminFetch.mock.calls[0]?.[0] as Request;
      expect(forwardedRequest.url).toContain("/v1/support/tickets");
      expect(forwardedRequest.headers.get("x-user-id")).toBe("user-1");
      expect(forwardedRequest.headers.get("x-user-email")).toBe("customer@test.com");
    });

    it("routes provider sync status through CONNECTOR_SYNC when bound", async () => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "t1", role: "member" });
      let forwardedRequest: Request | undefined;
      const connectorSync = {
        fetch: vi.fn((request: Request) => {
          forwardedRequest = request;
          return Promise.resolve(
            new Response(JSON.stringify({ provider: "zendesk", status: "healthy" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            })
          );
        }),
      };
      const env = createMockEnv({ CONNECTOR_SYNC: connectorSync });
      const req = new Request(
        "https://gateway.spineworkspace.com/api/v1/connectors/zendesk/sync-status",
        {
          headers: { Authorization: `Bearer ${validToken}` },
        }
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body.status).toBe("healthy");
      expect(connectorSync.fetch).toHaveBeenCalledTimes(1);
      expect(forwardedRequest).toBeInstanceOf(Request);
      if (!(forwardedRequest instanceof Request)) {
        throw new Error("Expected CONNECTOR_SYNC to receive a Request");
      }
      expect(forwardedRequest.url).toContain("/api/status/t1/zendesk");
    });

    it("falls back to CONNECTOR_STATUS KV for provider sync status when CONNECTOR_SYNC is unavailable", async () => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "t1", role: "member" });
      const env = createMockEnv({
        CONNECTOR_SYNC: undefined,
        CONNECTOR_STATUS: createMockKv({
          "sync:t1:zendesk": JSON.stringify({
            provider: "zendesk",
            status: "healthy",
            entitiesSynced: 12,
          }),
        }),
      });
      const req = new Request(
        "https://gateway.spineworkspace.com/api/v1/connectors/zendesk/sync-status",
        {
          headers: { Authorization: `Bearer ${validToken}` },
        }
      );

      const res = await gateway.fetch(req, env, createMockCtx());
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body.provider).toBe("zendesk");
      expect(body.status).toBe("healthy");
      expect(body.entitiesSynced).toBe(12);
    });

    it("returns all connector sync statuses for the authenticated tenant", async () => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "t1", role: "member" });
      const env = createMockEnv({
        CONNECTOR_SYNC: undefined,
        CONNECTOR_STATUS: createMockKv({
          "sync:t1:zendesk": JSON.stringify({ provider: "zendesk", status: "healthy" }),
          "sync:t1:hubspot": JSON.stringify({ provider: "hubspot", status: "syncing" }),
        }),
      });
      const req = new Request("https://gateway.spineworkspace.com/api/v1/connectors/sync-status", {
        headers: { Authorization: `Bearer ${validToken}` },
      });

      const res = await gateway.fetch(req, env, createMockCtx());
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body.tenantId).toBe("t1");
      expect(body.connectors.zendesk.status).toBe("healthy");
      expect(body.connectors.hubspot.status).toBe("syncing");
    });

    it("forwards unmatched /api/* routes to Hub Controller", async () => {
      mockSupabaseAuth({ id: "user-1" }, { tenant_id: "t1", role: "member" });
      const env = createMockEnv({ DB: createMockDb({ id: "workspace-t1", tenantId: "t1" }) });
      const req = new Request("https://gateway.spineworkspace.com/api/v1/nonexistent", {
        headers: { Authorization: `Bearer ${validToken}` },
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(env.HUB_CONTROLLER.fetch).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(200);
    });

    it("returns 410 Gone for retired legacy /api/auth/{register,login,me} routes without calling HUB_CONTROLLER", async () => {
      const env = createMockEnv();
      for (const [method, path] of [
        ["POST", "/api/auth/login"],
        ["POST", "/api/auth/register"],
        ["GET", "/api/auth/me"],
      ] as const) {
        const req = new Request(`https://gateway.spineworkspace.com${path}`, { method });
        const res = await gateway.fetch(req, env, createMockCtx());
        expect(res.status).toBe(410);
        const body = (await res.json()) as { error: string };
        expect(body.error).toBe("legacy_auth_retired");
      }
      expect(env.HUB_CONTROLLER.fetch).not.toHaveBeenCalled();
    });
  });

  // ─── Webhooks ─────────────────────────────────────────────
  describe("Webhook handling", () => {
    it("should deny webhooks from unknown providers", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/webhooks/unknown", {
        method: "POST",
        body: "{}",
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(401);
    });

    it("should deny HubSpot webhooks with invalid signature", async () => {
      const env = createMockEnv({ HUBSPOT_WEBHOOK_SECRET: "test-secret" });
      const req = new Request("https://gateway.spineworkspace.com/webhooks/hubspot", {
        method: "POST",
        headers: {
          "x-hubspot-signature-v3": "invalid-sig",
          "x-hubspot-request-timestamp": String(Math.floor(Date.now() / 1000)),
        },
        body: '{"test":true}',
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(401);
    });

    it("should deny HubSpot webhooks with stale timestamps (>300s)", async () => {
      const env = createMockEnv({ HUBSPOT_WEBHOOK_SECRET: "test-secret" });
      const staleTimestamp = String(Math.floor(Date.now() / 1000) - 600);
      const req = new Request("https://gateway.spineworkspace.com/webhooks/hubspot", {
        method: "POST",
        headers: {
          "x-hubspot-signature-v3": "some-sig",
          "x-hubspot-request-timestamp": staleTimestamp,
        },
        body: "{}",
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(401);
    });

    it("should route billing webhooks to billing service (no external signature check)", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/webhooks/billing/stripe", {
        method: "POST",
        body: '{"type":"invoice.paid"}',
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      // billing webhooks bypass gateway's signature check — delegated to billing service
      expect(res.status).not.toBe(401);
    });

    it("should route signed GitHub webhooks through gateway to ingress with tenant resolution and idempotency", async () => {
      const connectorStatus = createMockKv({ "github:installation:99:tenant": "tenant-github" });
      const webhookLog = createMockKv();
      const pipelineQueue = { send: vi.fn(async () => undefined) };
      const bff = {
        fetch: vi.fn(async () => new Response(JSON.stringify({ delivered: 1 }), { status: 200 })),
      };

      const ingressEnv = {
        BFF: bff,
        CONNECTOR: { fetch: vi.fn(async () => new Response("connector fallback")) },
        PIPELINE_QUEUE: pipelineQueue,
        CONNECTOR_STATUS: connectorStatus,
        WEBHOOK_LOG: webhookLog,
        GITHUB_WEBHOOK_SECRET: "github-secret",
        ENVIRONMENT: "production",
        INGRESS_DB: new FakeD1(),
        BINDING_AUTHORITY: { resolveBinding: async () => ({ armed: true }) },
      } as any;

      const env = createMockEnv({
        GITHUB_WEBHOOK_SECRET: "github-secret",
        WEBHOOK_INGRESS: {
          fetch: (request: Request) => fetchViaWebhookIngress(request, ingressEnv),
        },
      });

      const payload = JSON.stringify({
        installation: { id: 99 },
        action: "opened",
        pull_request: { id: 123, number: 42 },
      });
      const headers = {
        "x-github-event": "pull_request",
        "x-github-delivery": "delivery-123",
        "x-hub-signature-256": signWebhook("github-secret", payload, "sha256="),
      };

      const res1 = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/webhooks/github", {
          method: "POST",
          headers,
          body: payload,
        }),
        env,
        createMockCtx()
      );
      expect(res1.status).toBe(202);
      const body1 = (await res1.json()) as any;
      expect(body1.tenant_id).toBe("tenant-github");
      expect(body1.status).toBe("accepted");
      expect(body1.handoff_confirmed).toBe(true);
      expect(pipelineQueue.send).toHaveBeenCalledTimes(1);

      const res2 = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/webhooks/github", {
          method: "POST",
          headers,
          body: payload,
        }),
        env,
        createMockCtx()
      );
      expect(res2.status).toBe(200);
      const body2 = (await res2.json()) as any;
      expect(body2.status).toBe("duplicate");
      expect(body2.duplicates).toBe(1);
      expect(pipelineQueue.send).toHaveBeenCalledTimes(1);
    });

    it("should route signed Salesforce webhooks through gateway to ingress with tenant resolution", async () => {
      const connectorStatus = createMockKv({
        "salesforce:org:sf-org-1:tenant": "tenant-salesforce",
      });
      const pipelineQueue = { send: vi.fn(async () => undefined) };
      const bff = {
        fetch: vi.fn(async () => new Response(JSON.stringify({ delivered: 1 }), { status: 200 })),
      };

      const ingressEnv = {
        BFF: bff,
        CONNECTOR: { fetch: vi.fn(async () => new Response("connector fallback")) },
        PIPELINE_QUEUE: pipelineQueue,
        CONNECTOR_STATUS: connectorStatus,
        WEBHOOK_LOG: createMockKv(),
        SALESFORCE_WEBHOOK_SECRET: "salesforce-secret",
        ENVIRONMENT: "production",
        INGRESS_DB: new FakeD1(),
        BINDING_AUTHORITY: { resolveBinding: async () => ({ armed: true }) },
      } as any;

      const env = createMockEnv({
        SALESFORCE_WEBHOOK_SECRET: "salesforce-secret",
        WEBHOOK_INGRESS: {
          fetch: (request: Request) => fetchViaWebhookIngress(request, ingressEnv),
        },
      });

      const payload = JSON.stringify({
        event: { type: "account_update" },
        payload: {
          org_id: "sf-org-1",
          sobject: {
            Id: "001xx000003DHP0",
            attributes: { type: "Account" },
          },
        },
      });

      const res = await gateway.fetch(
        new Request("https://gateway.spineworkspace.com/webhooks/salesforce", {
          method: "POST",
          headers: {
            "x-salesforce-signature": signWebhook("salesforce-secret", payload),
          },
          body: payload,
        }),
        env,
        createMockCtx()
      );

      expect(res.status).toBe(202);
      const body = (await res.json()) as any;
      expect(body.tenant_id).toBe("tenant-salesforce");
      expect(body.status).toBe("accepted");
      expect(body.handoff_confirmed).toBe(true);
      expect(pipelineQueue.send).toHaveBeenCalledTimes(1);
    });

    it("should route custom connector webhook providers to CONNECTOR", async () => {
      const env = createMockEnv();
      const req = new Request("https://gateway.spineworkspace.com/webhooks/whatsapp", {
        method: "POST",
        body: '{"message":"hi"}',
      });

      const res = await gateway.fetch(req, env, createMockCtx());

      expect(res.status).toBe(200);
      expect(env.CONNECTOR.fetch).toHaveBeenCalled();
    });
  });
});
