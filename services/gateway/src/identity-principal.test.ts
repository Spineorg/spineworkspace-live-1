import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("./lib/safe-error", () => ({ internalErrorResponse: () => Response.json({ error: "unavailable" }, { status: 503 }) }));
vi.mock("./lib/jwt", () => ({ signJWT: vi.fn(), verifyJWT: vi.fn() }));
vi.mock("./effective-config-boot", () => ({ resolveIdentityProjectIdForRuntime: () => null }));

import { clearNeonAuthJwksCache } from "@spineworkspace/types";
import { routeAuthRequest } from "./auth";
import { resolveIdentityPrincipal } from "./identity-principal";
import type { Env } from "./index";

describe("signed Neon tenant claims through Gateway identity and membership boundary", () => {
  const authUrl = "https://auth.example.test/neondb/auth";
  let keys: CryptoKeyPair;
  let publicKey: JsonWebKey;

  beforeAll(async () => {
    keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
    publicKey = await crypto.subtle.exportKey("jwk", keys.publicKey) as JsonWebKey;
  });

  afterEach(() => { clearNeonAuthJwksCache(); vi.unstubAllGlobals(); });

  async function signedSession(extra: Record<string, unknown> = {}) {
    const header = Buffer.from(JSON.stringify({ alg: "EdDSA", kid: "fixture-key" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ sub: "person", iss: authUrl, aud: authUrl, exp: Math.floor(Date.now() / 1000) + 600, email: "person@example.test", ...extra })).toString("base64url");
    const input = `${header}.${payload}`;
    const signature = await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(input));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ keys: [{ ...publicKey, kid: "fixture-key" }] })));
    return `${input}.${Buffer.from(signature).toString("base64url")}`;
  }

  function emptyMembershipEnv() {
    const raw = new DatabaseSync(":memory:");
    raw.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, slug TEXT, plan TEXT, status TEXT NOT NULL DEFAULT 'active');
      CREATE TABLE tenant_users (id TEXT, principal_id TEXT, tenant_id TEXT, email TEXT, name TEXT, role TEXT, status TEXT, metadata TEXT);`);
    const statement = (sql: string, params: unknown[] = []) => ({
      bind: (...args: unknown[]) => statement(sql, args),
      async all<T>() { return { results: raw.prepare(sql).all(...params as string[]) as T[] }; },
      async first<T>() { return raw.prepare(sql).get(...params as string[]) as T ?? null; },
      async run() { throw new Error("Unresolved identity must not write a membership"); },
    });
    return { raw, env: { NEON_AUTH_URL: authUrl, DB: { prepare: (sql: string) => statement(sql) } } as unknown as Env };
  }

  it("preserves signed two-tenant ambiguity and never treats it as a new organization", async () => {
    const token = await signedSession({ tenants: ["tenant-a", "tenant-b"] });
    const principal = await resolveIdentityPrincipal(token, { NEON_AUTH_URL: authUrl });
    expect(principal).toMatchObject({ userId: "person", tenantId: "", membershipTenantIds: ["tenant-a", "tenant-b"], needsTenantSelection: true });

    const { raw, env } = emptyMembershipEnv();
    try {
      const request = (selectedTenant?: string) => new Request("https://gateway.example.test/api/v1/auth/me", {
        headers: { authorization: `Bearer ${token}`, ...(selectedTenant ? { "x-tenant-id": selectedTenant } : {}) },
      });
      const response = await routeAuthRequest(request(), env);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ tenant_id: null, needsTenantSelection: true, tenants: [], allowed_domains: [] });
      expect((await routeAuthRequest(request("tenant-a"), env)).status).toBe(403);
      expect(raw.prepare("SELECT COUNT(*) AS n FROM tenant_users").get()).toEqual({ n: 0 });
    } finally { raw.close(); }
  });

  it("keeps a signed session without memberships eligible for first-time setup", async () => {
    const token = await signedSession();
    const principal = await resolveIdentityPrincipal(token, { NEON_AUTH_URL: authUrl });
    expect(principal).toMatchObject({ userId: "person", tenantId: "", membershipTenantIds: [], needsTenantSelection: false });
    const { raw, env } = emptyMembershipEnv();
    try {
      const response = await routeAuthRequest(new Request("https://gateway.example.test/api/v1/auth/me", { headers: { authorization: `Bearer ${token}` } }), env);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ tenant_id: null, needsTenantSelection: false });
    } finally { raw.close(); }
  });

  it("rejects a selected tenant that is absent from the signed membership list", async () => {
    const inconsistent = await signedSession({ tenants: ["tenant-a", "tenant-b"], dct: "foreign" });
    expect(await resolveIdentityPrincipal(inconsistent, { NEON_AUTH_URL: authUrl })).toBeNull();
    const empty = await signedSession({ tenants: [], tenant_id: "tenant-a" });
    expect(await resolveIdentityPrincipal(empty, { NEON_AUTH_URL: authUrl })).toBeNull();
  });
});
