/**
 * SpineWorkspace Store Service - Test Suite
 *
 * Tests for file upload, R2 storage, tenant isolation,
 * file listing, and knowledge ingest triggering.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import app from "./index";
import { mintStoreAssertion } from "./token-authority";

// =============================================================================
// HELPERS
// =============================================================================

function env(overrides: Record<string, unknown> = {}) {
  return {
    DB: {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          run: vi.fn(() => Promise.resolve({ success: true })),
          first: vi.fn(() => Promise.resolve(null)),
          all: vi.fn(() => Promise.resolve({ results: [] })),
        })),
      })),
    },
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_KEY: "test-key",
    R2_BUCKET: {
      put: vi.fn(() => Promise.resolve()),
      get: vi.fn(() => Promise.resolve(null)),
      list: vi.fn(() => Promise.resolve({ objects: [] })),
    },
    KNOWLEDGE: {
      fetch: vi.fn(() => Promise.resolve(new Response("ok"))),
    },
    ENVIRONMENT: "test",
    OAUTH_HS256_SECRET: "oauth-test-secret",
    OAUTH_ISSUER: "https://auth.spineworkspace.com",
    OAUTH_RESOURCE: "https://mcp.spineworkspace.com",
    ...overrides,
  } as any;
}

const OAUTH_SECRET = "oauth-test-secret";
const OAUTH_ISSUER = "https://auth.spineworkspace.com";
const OAUTH_AUDIENCE = "https://mcp.spineworkspace.com";

async function signHs256(payload: Record<string, unknown>, secret = OAUTH_SECRET): Promise<string> {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(
    JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 3600,
      iss: OAUTH_ISSUER,
      aud: OAUTH_AUDIENCE,
      ...payload,
    })
  ).toString("base64url");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${body}`));
  const bytes = new Uint8Array(signature);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const sig = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return `${header}.${body}.${sig}`;
}

function unsignedJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

function mockFetch(responses: Record<string, unknown>) {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    for (const [key, val] of Object.entries(responses)) {
      if (url.includes(key)) {
        return new Response(JSON.stringify(val), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("[]", { status: 200 });
  }) as any;
}

// =============================================================================
// TESTS
// =============================================================================

describe("Store Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Health check", () => {
    it("should return operational status", async () => {
      const res = await app.request("/", {}, env());
      const body = (await res.json()) as any;

      expect(res.status).toBe(200);
      expect(body.service).toContain("Store");
      expect(body.status).toBe("operational");
    });
  });

  describe("POST /store/files", () => {
    it("should reject requests without authentication", async () => {
      mockFetch({});
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-tenant-id": "iw-customer-zero",
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env()
      );

      expect(res.status).toBe(401);
    });

    it("should reject a Bearer token that is not a membership JWT", async () => {
      mockFetch({});
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer session",
            "x-tenant-id": "tenant-1",
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env()
      );

      expect(res.status).toBe(401);
    });

    it("rejects an unsigned token that names a victim tenant", async () => {
      mockFetch({});
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${unsignedJwt({ sub: "attacker", tenant_id: "victim-tenant" })}`,
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env()
      );

      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ code: "UNAUTHENTICATED" });
    });

    it("should reject authenticated requests without tenant context", async () => {
      mockFetch({});
      const token = await signHs256({ sub: "user-1" });
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env()
      );

      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "TENANT_REQUIRED" });
    });

    it("should reject a forged tenant header that does not match the JWT", async () => {
      mockFetch({});
      const token = await signHs256({ sub: "user-1", tenant_id: "tenant-1" });
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "x-tenant-id": "tenant-b",
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env()
      );

      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "TENANT_MISMATCH" });
    });

    it("should reject a forged user header that does not match the JWT", async () => {
      mockFetch({});
      const token = await signHs256({ sub: "user-1", tenant_id: "tenant-1" });
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "x-tenant-id": "tenant-1",
            "x-user-id": "attacker",
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env()
      );

      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "PRINCIPAL_MISMATCH" });
    });

    it("should reject invalid file metadata", async () => {
      mockFetch({});
      const token = await signHs256({ sub: "user-1", tenant_id: "tenant-1" });
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "x-tenant-id": "tenant-1",
          },
          body: JSON.stringify({}), // missing required 'name'
        },
        env()
      );

      expect(res.status).toBe(400);
    });

    it("should create file record and return upload URL", async () => {
      mockFetch({ files: [{ id: "file-1" }] });
      const token = await signHs256({ sub: "user-1", tenant_id: "tenant-1" });
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "x-tenant-id": "tenant-1",
          },
          body: JSON.stringify({ name: "test.pdf", content_type: "application/pdf" }),
        },
        env()
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.success).toBe(true);
      expect(body.data.file_id).toBeDefined();
      expect(body.data.upload_url).toContain("/upload");
    });

    it("rejects a service secret that selects a tenant by header", async () => {
      mockFetch({ files: [{ id: "file-1" }] });
      const res = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-service-secret": "sekrit",
            "x-tenant-id": "tenant-1",
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env({ SERVICE_SECRET: "sekrit" })
      );

      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ code: "STORE_ASSERTION_REQUIRED" });
    });

    it("accepts a service assertion and ignores a swapped tenant header", async () => {
      mockFetch({ files: [{ id: "file-1" }] });
      const assertion = await mintStoreAssertion("sekrit", "tenant-1");
      const swapped = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-service-secret": "sekrit",
            "x-store-assertion": assertion,
            "x-tenant-id": "victim-tenant",
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env({ SERVICE_SECRET: "sekrit" })
      );
      expect(swapped.status).toBe(403);

      const accepted = await app.request(
        "/store/files",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-service-secret": "sekrit",
            "x-store-assertion": assertion,
          },
          body: JSON.stringify({ name: "test.pdf" }),
        },
        env({ SERVICE_SECRET: "sekrit" })
      );
      expect(accepted.status).toBe(200);
    });
  });

  describe("GET /store/files", () => {
    it("should reject without tenant", async () => {
      mockFetch({});
      const token = await signHs256({ sub: "user-1" });
      const res = await app.request(
        "/store/files",
        { headers: { Authorization: `Bearer ${token}` } },
        env()
      );

      expect(res.status).toBe(403);
    });

    it("should list files for a tenant", async () => {
      const files = [{ id: "f1", name: "test.pdf" }];
      mockFetch({ files: files });
      const token = await signHs256({ sub: "user-1", tenant_id: "tenant-1" });

      const res = await app.request(
        "/store/files",
        {
          headers: { Authorization: `Bearer ${token}`, "x-tenant-id": "tenant-1" },
        },
        env()
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body.success).toBe(true);
    });
  });

  describe("GET /store/files/:id", () => {
    it("should return 404 for missing file", async () => {
      mockFetch({ files: [] });
      const token = await signHs256({ sub: "user-1", tenant_id: "tenant-1" });

      const res = await app.request(
        "/store/files/nonexistent",
        {
          headers: { Authorization: `Bearer ${token}`, "x-tenant-id": "tenant-1" },
        },
        env()
      );

      expect(res.status).toBe(404);
    });
  });
});
