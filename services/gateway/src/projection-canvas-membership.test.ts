import { beforeEach, describe, expect, it, vi } from "vitest";

const seam = vi.hoisted(() => ({
  identity: vi.fn(),
  projection: vi.fn(),
  context: vi.fn(),
  permissions: vi.fn((role: string) => [`role:${role}`]),
}));

// Only identity verification and downstream rendering are fixtures. The RPC
// boundary, request authority, membership selection and workspace lookup run
// their real code. This does not claim a live Neon or connected-data result.
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: seam.identity }));
vi.mock("./projections", () => ({
  resolveAuthenticatedProjectionContext: seam.projection,
  routeProjectionRequest: async (_request: Request, _env: unknown, context: unknown) =>
    Response.json({ context }),
}));
vi.mock("./index", () => ({ projectionAuthorityPorts: () => ({}) }));
vi.mock("./context-fetch", () => ({
  contextConfigPinFromEnv: () => null,
  deriveContextPermissions: seam.permissions,
  routeContextFetchRequest: seam.context,
}));
vi.mock("./universal-entry", () => ({
  contextEmptyStateResponse: async (response: Response) => response,
  resolveWorkbenchState: async () => ({ state: "ready" }),
}));

import { ProjectionCanvas } from "./projection-canvas";
import type { Env } from "./index";

const PRINCIPAL = "verified-neon-user";
const TENANT = "tenant-from-membership";
const WORKSPACE = "workspace-from-membership";
const principal = {
  userId: PRINCIPAL, email: "member@example.com", roles: ["owner"],
  tenantId: "", membershipTenantIds: [], needsTenantSelection: false,
  surface: "spineworkspace-web",
};
type Membership = { id?: string; principal_id: string | null; tenant_id: string; role: string; status: string };

function membershipStore(rows: Membership[], options: { fail?: boolean; workspace?: boolean } = {}) {
  const calls: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          calls.push({ sql, args });
          return {
            async all() {
              if (options.fail) throw new Error("membership store unavailable");
              if (!sql.includes("FROM tenant_users")) throw new Error("Unexpected query");
              expect(sql).toContain("status = 'active'");
              // Model both predicates so the legacy-id collision regression
              // fails if an explicitly different principal is accepted by OR id.
              const strictLegacy = sql.includes("COALESCE(principal_id, '') = ''");
              return { results: rows.filter((row) => row.status === "active" && (
                row.principal_id === args[0] ||
                (row.id === args[1] && (!strictLegacy || !row.principal_id))
              )) };
            },
            async first() {
              if (!sql.includes("FROM workspaces")) throw new Error("Unexpected query");
              expect(sql).toContain("tenant_id = ?");
              return options.workspace === false ? null : { id: WORKSPACE };
            },
          };
        },
      };
    },
  };
  return { db, calls };
}

function canvas(db?: unknown) {
  return new ProjectionCanvas({} as never, { DB: db } as Env);
}
const input = {
  op: "projections" as const, bearerToken: "fixture.neon.jwt",
  requestOrigin: "https://app.spineworkspace.com", path: "/profile?projection=finance",
};
const active = { principal_id: PRINCIPAL, tenant_id: TENANT, role: "viewer", status: "active" };

beforeEach(() => {
  vi.clearAllMocks();
  seam.identity.mockResolvedValue(principal);
  seam.projection.mockImplementation(async (context: unknown) => ({ status: "ok", context }));
  seam.context.mockResolvedValue(Response.json({ ok: true }));
});

describe("Canvas RPC durable Neon membership", () => {
  it("opens the authorized workspace without tenant claims and excludes other principals", async () => {
    const store = membershipStore([active, { ...active, principal_id: "other-user", tenant_id: "other-tenant" }]);
    const result = await canvas(store.db).query(input);
    expect(result).toMatchObject({ status: 200, body: { context: {
      tenantId: TENANT, principalId: PRINCIPAL, workspaceId: WORKSPACE,
    } } });
    expect(store.calls).toHaveLength(2);
    expect(store.calls[0].args).toEqual([PRINCIPAL, PRINCIPAL]);
    expect(store.calls[1].args).toEqual([TENANT]);
    expect(store.calls.every(({ sql }) => sql.trim().startsWith("SELECT"))).toBe(true);
  });

  it("derives context permissions from the active membership, never the identity role", async () => {
    const store = membershipStore([active]);
    const result = await canvas(store.db).query({ ...input, op: "context", body: {} });
    expect(result.status).toBe(200);
    expect(seam.permissions).toHaveBeenCalledWith("viewer");
    expect(seam.context.mock.calls[0][2]).toMatchObject({
      tenantId: TENANT, principalId: PRINCIPAL, workspaceId: WORKSPACE, roles: ["viewer"],
    });
  });

  it("does not treat a matching legacy row id as authority for another explicit principal", async () => {
    const store = membershipStore([{ ...active, id: PRINCIPAL, principal_id: "another-principal" }]);
    expect((await canvas(store.db).query(input)).status).toBe(403);
    expect(store.calls).toHaveLength(1);
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it("retains the legacy row-id match only when explicit principal authority is absent", async () => {
    const store = membershipStore([{ ...active, id: PRINCIPAL, principal_id: null }]);
    expect((await canvas(store.db).query(input)).status).toBe(200);
    expect(store.calls[1].args).toEqual([TENANT]);
  });

  it("uses an explicitly selected active membership and its role for context", async () => {
    const selected = { ...active, tenant_id: "tenant-b", role: "editor" };
    const store = membershipStore([active, selected]);
    const result = await canvas(store.db).query({ ...input, op: "context", requestedTenantId: "tenant-b" });
    expect(result.status).toBe(200);
    expect(store.calls[1].args).toEqual(["tenant-b"]);
    expect(seam.permissions).toHaveBeenCalledWith("editor");
    expect(seam.context.mock.calls[0][2]).toMatchObject({ tenantId: "tenant-b", roles: ["editor"] });
  });

  it.each(["not-a-membership", "revoked-tenant"])("denies requested tenant %s without silently changing tenant", async (requestedTenantId) => {
    const store = membershipStore([active, { ...active, tenant_id: "revoked-tenant", status: "revoked" }]);
    expect((await canvas(store.db).query({ ...input, requestedTenantId })).status).toBe(403);
    expect(store.calls).toHaveLength(1);
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it.each([
    ["no membership", []],
    ["revoked membership", [{ ...active, status: "revoked" }]],
    ["ambiguous memberships", [active, { ...active, tenant_id: "another-authorized-tenant" }]],
  ])("denies %s before loading a workspace or projection", async (_label, rows) => {
    const store = membershipStore(rows as Membership[]);
    expect(await canvas(store.db).query(input)).toMatchObject({ status: 403, body: { error: "CANVAS_SESSION_DENIED" } });
    expect(store.calls).toHaveLength(1);
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it.each(["missing", "failed"]) ("fails closed when membership storage is %s", async (state) => {
    const store = membershipStore([active], { fail: true });
    expect((await canvas(state === "missing" ? undefined : store.db).query(input)).status).toBe(403);
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it("requires an existing workspace and never provisions one from a read", async () => {
    const store = membershipStore([active], { workspace: false });
    expect((await canvas(store.db).query(input)).status).toBe(403);
    expect(store.calls.every(({ sql }) => sql.trim().startsWith("SELECT"))).toBe(true);
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it("rejects an invalid identity before querying membership", async () => {
    seam.identity.mockResolvedValue(null);
    const store = membershipStore([active]);
    expect((await canvas(store.db).query(input)).status).toBe(403);
    expect(store.calls).toHaveLength(0);
  });

  it("rejects malformed selection headers without throwing an RPC error", async () => {
    const store = membershipStore([active]);
    expect((await canvas(store.db).query({ ...input, requestedTenantId: "tenant-a\nx-user-role:owner" })).status).toBe(403);
    expect(store.calls).toHaveLength(0);
    expect(seam.projection).not.toHaveBeenCalled();
  });

  it("keeps the audience requirement after resolving membership", async () => {
    const store = membershipStore([active]);
    expect(await canvas(store.db).query({ ...input, requestOrigin: undefined })).toMatchObject({
      status: 403, body: { error: "CANVAS_AUDIENCE_REQUIRED" },
    });
    expect(seam.projection).not.toHaveBeenCalled();
  });
});
