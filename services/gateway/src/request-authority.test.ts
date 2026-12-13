import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regression tests for the Gateway trusted authorization boundary.
 *
 * These drive resolveRequestAuthority() through its real code path, injecting a
 * verified principal via the identity-adapter seam and a fake membership store.
 * Tenant/user/role are asserted to come from a verified credential + ACTIVE
 * membership only — caller-supplied trust headers are never authoritative.
 *
 * Matrix cases covered at this layer:
 *   - missing authentication                → 401
 *   - invalid bearer token                  → 401
 *   - forged x-tenant-id (cross-tenant)     → 403
 *   - valid token requesting another tenant → 403
 *   - no active membership (revoked/none)   → 403
 *   - membership store unavailable / error  → 503 (fail closed)
 *   - multi-tenant without selection        → 403 (selection required)
 *   - verified membership                   → authorized
 *   - forged x-user-role cannot escalate    → role from membership
 *   - forged x-user-id cannot impersonate   → userId from principal
 *
 * Connector-binding revocation, agent delegation, and cross-tenant MCP are a
 * separate authority layer (govern/capability/connector) and are tested there —
 * not claimed here.
 */

const identity = vi.hoisted(() => ({
  resolveIdentityPrincipal: vi.fn(),
}));

vi.mock("./identity-principal", () => identity);

import {
  bearerTokenFromRequest,
  resolveRequestAuthority,
  type ResolveAuthorityEnv,
} from "./request-authority";

type Member = { id?: string; tenant_id: string | null; role?: string | null };

function fakeDb(rows: Member[], opts: { throwOnQuery?: boolean } = {}) {
  return {
    prepare() {
      return {
        bind() {
          return {
            async all<T>() {
              if (opts.throwOnQuery) throw new Error("membership store down");
              return { results: rows as unknown as T[] };
            },
          };
        },
      };
    },
  };
}

function env(db: unknown): ResolveAuthorityEnv {
  return { DB: db as never };
}

function req(headers: Record<string, string> = {}): Request {
  return new Request("https://gateway.spineworkspace.com/api/v1/capabilities", {
    headers: { Authorization: "Bearer good.token.sig", ...headers },
  });
}

const principal = {
  userId: "user-1",
  email: "ada@spineworkspace.com",
  tenantId: "",
  roles: ["member"],
  membershipTenantIds: [],
  needsTenantSelection: false,
  surface: "spineworkspace-web",
};

beforeEach(() => {
  identity.resolveIdentityPrincipal.mockReset();
});

describe("bearerTokenFromRequest", () => {
  it("extracts a Bearer token", () => {
    expect(bearerTokenFromRequest(req({ Authorization: "Bearer a.b.c" }))).toBe("a.b.c");
  });
  it("returns null without Authorization", () => {
    expect(bearerTokenFromRequest(new Request("https://x/"))).toBeNull();
  });
  it("returns null for a non-Bearer scheme", () => {
    expect(bearerTokenFromRequest(req({ Authorization: "Basic zz" }))).toBeNull();
  });
});

describe("resolveRequestAuthority — authentication", () => {
  it("Missing authentication → 401", async () => {
    const r = await resolveRequestAuthority(new Request("https://x/"), env(fakeDb([])));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(401);
    expect(identity.resolveIdentityPrincipal).not.toHaveBeenCalled();
  });

  it("Invalid bearer token → 401", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue(null);
    const r = await resolveRequestAuthority(req(), env(fakeDb([])));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(401);
      expect(r.code).toBe("UNAUTHENTICATED");
    }
  });
});

describe("resolveRequestAuthority — membership and tenant isolation", () => {
  it("No active membership (revoked / never granted) → 403, never a default tenant", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue(principal);
    const r = await resolveRequestAuthority(req(), env(fakeDb([])));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(403);
      expect(r.code).toBe("TENANT_REQUIRED");
    }
  });

  it("Membership lookup error → 503 fail closed", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue(principal);
    const r = await resolveRequestAuthority(req(), env(fakeDb([], { throwOnQuery: true })));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(503);
      expect(r.code).toBe("MEMBERSHIP_LOOKUP_UNAVAILABLE");
    }
  });

  it("Membership store not bound → 503 fail closed", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue(principal);
    const r = await resolveRequestAuthority(req(), env(null));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(503);
      expect(r.code).toBe("MEMBERSHIP_STORE_UNAVAILABLE");
    }
  });

  it("Verified single membership → authorized with the membership role", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue({
      ...principal,
      tenantId: "tenant-a",
      membershipTenantIds: ["tenant-a"],
    });
    const r = await resolveRequestAuthority(
      req({ "x-tenant-id": "tenant-a" }),
      env(fakeDb([{ tenant_id: "tenant-a", role: "member" }]))
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.tenantId).toBe("tenant-a");
      expect(r.userId).toBe("user-1");
      expect(r.role).toBe("member");
    }
  });

  it("Forged x-tenant-id (cross-tenant) → 403, not silently reassigned", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue({
      ...principal,
      tenantId: "tenant-a",
      membershipTenantIds: ["tenant-a"],
    });
    const r = await resolveRequestAuthority(
      req({ "x-tenant-id": "tenant-victim" }),
      env(fakeDb([{ tenant_id: "tenant-a", role: "member" }]))
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(403);
      expect(r.code).toBe("TENANT_MISMATCH");
    }
  });

  it("Valid token requesting another tenant → 403", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue({
      ...principal,
      tenantId: "tenant-a",
      membershipTenantIds: ["tenant-a"],
    });
    const r = await resolveRequestAuthority(
      req({ "x-tenant-id": "tenant-b" }),
      env(fakeDb([{ tenant_id: "tenant-a", role: "admin" }]))
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(403);
  });

  it("Multi-tenant user without selection → 403 selection required", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue({
      ...principal,
      membershipTenantIds: ["tenant-a", "tenant-b"],
      needsTenantSelection: true,
    });
    const r = await resolveRequestAuthority(
      req(),
      env(fakeDb([{ tenant_id: "tenant-a" }, { tenant_id: "tenant-b" }]))
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(403);
      expect(r.code).toBe("TENANT_SELECTION_REQUIRED");
    }
  });

  it("Multi-tenant user with authorized selection → authorized", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue({
      ...principal,
      membershipTenantIds: ["tenant-a", "tenant-b"],
    });
    const r = await resolveRequestAuthority(
      req({ "x-tenant-id": "tenant-b" }),
      env(fakeDb([{ tenant_id: "tenant-a" }, { tenant_id: "tenant-b", role: "editor" }]))
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.tenantId).toBe("tenant-b");
      expect(r.role).toBe("editor");
    }
  });
});

describe("resolveRequestAuthority — trust headers never grant authority", () => {
  it("Forged x-user-role cannot escalate: role comes from membership", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue({
      ...principal,
      tenantId: "tenant-a",
    });
    const r = await resolveRequestAuthority(
      req({ "x-tenant-id": "tenant-a", "x-user-role": "owner" }),
      env(fakeDb([{ tenant_id: "tenant-a", role: "viewer" }]))
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.role).toBe("viewer"); // NOT "owner"
  });

  it("Forged x-user-id cannot impersonate: userId comes from the verified principal", async () => {
    identity.resolveIdentityPrincipal.mockResolvedValue({
      ...principal,
      tenantId: "tenant-a",
    });
    const r = await resolveRequestAuthority(
      req({ "x-tenant-id": "tenant-a", "x-user-id": "attacker-999" }),
      env(fakeDb([{ tenant_id: "tenant-a", role: "member" }]))
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.userId).toBe("user-1"); // NOT "attacker-999"
  });
});

// Exercise the actual query against SQLite; permissive mocks cannot prove tenant lifecycle.
it("rejects an active member of a suspended tenant and accepts it only while active", async () => {
  const DatabaseSync = process.getBuiltinModule("node:sqlite")!.DatabaseSync;
  const raw = new DatabaseSync(":memory:");
  try {
    raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT);
      CREATE TABLE tenant_users(id TEXT,principal_id TEXT,tenant_id TEXT,role TEXT,status TEXT);
      INSERT INTO tenants VALUES ('tenant-a','active');
      INSERT INTO tenant_users VALUES ('membership-a','user-1','tenant-a','owner','active');`);
    const db = { prepare(sql: string) { return { bind(...args: string[]) { return { async all() { return { results: raw.prepare(sql).all(...args) }; } }; } }; } };
    identity.resolveIdentityPrincipal.mockResolvedValue({ ...principal, tenantId: "tenant-a" });
    expect((await resolveRequestAuthority(req({ "x-tenant-id": "tenant-a" }), env(db))).ok).toBe(true);
    raw.exec("UPDATE tenants SET status='suspended'");
    expect(await resolveRequestAuthority(req({ "x-tenant-id": "tenant-a" }), env(db))).toMatchObject({ ok: false, status: 403 });
  } finally { raw.close(); }
});
