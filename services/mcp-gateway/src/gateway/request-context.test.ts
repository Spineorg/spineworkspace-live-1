import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearNeonAuthJwksCache } from "@spineworkspace/types";
import { resolveRequestContext } from "./request-context";

const baseUrl = "https://auth.example.test/neondb/auth";
const originalFetch = globalThis.fetch;

function encode(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function encodeBytes(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function request(token: string, tenantId?: string): Request {
  return new Request("https://mcp.example.test/mcp/discover", {
    headers: {
      Authorization: `Bearer ${token}`,
      ...(tenantId ? { "x-tenant-id": tenantId } : {}),
    },
  });
}

function membershipDb(rows: Array<{ id?: string; principal_id?: string | null; tenant_id: string | null; role?: string | null }>) {
  const withPrincipal = rows.map((row) => ({
    principal_id: row.principal_id === undefined ? "neon-user-1" : row.principal_id,
    ...row,
  }));
  const all = vi.fn(async () => ({ results: withPrincipal }));
  const bind = vi.fn(() => ({ all }));
  const prepare = vi.fn((_sql: string) => ({ bind }));
  return { db: { prepare } as unknown as D1Database, prepare, bind };
}

describe("Neon Auth MCP request context", () => {
  let keyPair: CryptoKeyPair;
  let jwk: JsonWebKey;
  const now = Math.floor(Date.now() / 1000);

  beforeEach(async () => {
    clearNeonAuthJwksCache();
    keyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
    jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey) as JsonWebKey;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(`${baseUrl}/.well-known/jwks.json`);
      return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "test-key", alg: "EdDSA" }] }));
    }));
  });

  afterEach(() => {
    vi.stubGlobal("fetch", originalFetch);
    clearNeonAuthJwksCache();
  });

  async function jwt(claims: Record<string, unknown> = {}): Promise<string> {
    const header = encode({ alg: "EdDSA", kid: "test-key" });
    const payload = encode({ sub: "neon-user-1", iss: baseUrl, aud: baseUrl, exp: now + 600, ...claims });
    const input = `${header}.${payload}`;
    const signature = await crypto.subtle.sign({ name: "Ed25519" }, keyPair.privateKey, new TextEncoder().encode(input));
    return `${input}.${encodeBytes(signature)}`;
  }

  it("derives tenant and role only from active membership", async () => {
    const { db, prepare, bind } = membershipDb([{ tenant_id: "tenant-a", role: "member" }]);
    const context = await resolveRequestContext(request(await jwt({ email: "person@example.test", role: "admin" })), {
      NEON_AUTH_URL: baseUrl,
      DB: db,
    });
    expect(context).toMatchObject({
      userId: "neon-user-1",
      tenantId: "tenant-a",
      roles: ["member"],
      permissions: [],
      authProvider: "neon-auth",
      allowedDomains: [],
      allowedConnectors: [],
      connectedConnectors: [],
    });
    expect(prepare.mock.calls[0][0]).toContain("status = 'active'");
    expect(bind).toHaveBeenCalledWith("neon-user-1", "neon-user-1");
  });

  it("rejects absent membership store and absent active membership", async () => {
    const token = await jwt();
    await expect(resolveRequestContext(request(token), { NEON_AUTH_URL: baseUrl })).rejects.toThrow("Membership store unavailable");
    const { db } = membershipDb([]);
    await expect(resolveRequestContext(request(token), { NEON_AUTH_URL: baseUrl, DB: db })).rejects.toThrow("No active tenant membership");
  });

  it("does not follow a legacy row id already linked to another principal", async () => {
    const { db } = membershipDb([
      { id: "neon-user-1", principal_id: "different-user", tenant_id: "tenant-a" },
    ]);
    await expect(resolveRequestContext(request(await jwt()), { NEON_AUTH_URL: baseUrl, DB: db }))
      .rejects.toThrow("No active tenant membership");
  });

  it("treats x-tenant-id as selection only, denying another tenant", async () => {
    const { db } = membershipDb([{ tenant_id: "tenant-a", role: "owner" }]);
    await expect(resolveRequestContext(request(await jwt(), "tenant-b"), { NEON_AUTH_URL: baseUrl, DB: db }))
      .rejects.toThrow("not an active membership");
    await expect(resolveRequestContext(request(await jwt({ tenant_id: "tenant-b" })), { NEON_AUTH_URL: baseUrl, DB: db }))
      .rejects.toThrow("not an active membership");
  });

  it("requires selection across multiple memberships", async () => {
    const { db } = membershipDb([
      { tenant_id: "tenant-a", role: "owner" },
      { tenant_id: "tenant-b", role: "viewer" },
    ]);
    const token = await jwt();
    await expect(resolveRequestContext(request(token), { NEON_AUTH_URL: baseUrl, DB: db }))
      .rejects.toThrow("not an active membership");
    const selected = await resolveRequestContext(request(token, "tenant-b"), { NEON_AUTH_URL: baseUrl, DB: db });
    expect(selected.tenantId).toBe("tenant-b");
    expect(selected.roles).toEqual(["viewer"]);
  });

  it("rejects expired and tampered Neon JWTs without legacy fallback", async () => {
    const { db } = membershipDb([{ tenant_id: "tenant-a" }]);
    await expect(resolveRequestContext(request(await jwt({ exp: now - 1 })), {
      NEON_AUTH_URL: baseUrl, DB: db,
    })).rejects.toThrow("Invalid Neon Auth token");
    const signed = await jwt();
    const parts = signed.split(".");
    parts[1] = encode({ sub: "other-user", iss: baseUrl, aud: baseUrl, exp: now + 600 });
    await expect(resolveRequestContext(request(parts.join(".")), {
      NEON_AUTH_URL: baseUrl, DB: db,
    })).rejects.toThrow("Invalid Neon Auth token");
  });

  it("continues accepting a legacy HS256 host JWT", async () => {
    const secret = "legacy-host-secret";
    const header = encode({ alg: "HS256" });
    const payload = encode({ sub: "host-principal", tenant_id: "legacy-tenant", exp: now + 600 });
    const input = `${header}.${payload}`;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(input));
    const context = await resolveRequestContext(request(`${input}.${encodeBytes(signature)}`), {
      NEON_AUTH_URL: baseUrl,
      AUTH_SECRET: secret,
    });
    expect(context).toMatchObject({ userId: "host-principal", tenantId: "legacy-tenant", authMethod: "oauth" });
  });
});
