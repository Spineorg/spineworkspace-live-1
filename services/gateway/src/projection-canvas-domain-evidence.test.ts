import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProjectionEngine } from "@spineworkspace/projection-engine";
const identity = vi.hoisted(() => vi.fn());
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity }));
vi.mock("./index", () => ({ projectionAuthorityPorts: () => ({}) }));
vi.mock("./projections", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./projections")>()),
  resolveAuthenticatedProjectionContext: async () => ({ status: "ok", context: trusted }),
}));
import { ProjectionCanvas } from "./projection-canvas";
import { routeProjectionRequest, type AuthenticatedProjectionContext } from "./projections";
import type { Env } from "./index";

const trusted: AuthenticatedProjectionContext = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  principalId: "user-a",
  hostname: "finance.spineworkspace.com",
  roleIds: ["finance"],
  departmentIds: ["finance"],
  industryId: null,
  policySnapshotId: "fixture-policy",
  permissions: ["work:read", "context:read"],
  entitlements: ["finance-workbench"],
  effectiveCapabilities: ["finance.*"],
  fieldPolicy: { allowedFieldIds: ["*"], deniedFieldIds: [] },
  contextLimits: {
    maxEntities: 100,
    maxRelationships: 500,
    relationshipDepth: 2,
    maxFields: 50,
    maxContextBytes: 131_072,
  },
  interaction: { materialSignal: false, pendingProposalId: null, canApprovePendingProposal: false },
  executableBindings: [],
};

let raw: DatabaseSync, env: Env;
const owner = vi.fn(async (_request: Request) => Response.json({ contextId: "retained-context" }));
const input = {
  op: "context" as const,
  bearerToken: "fixture-session",
  requestOrigin: "https://app.spineworkspace.com",
  body: {
    projection: { projectionId: "sales", viewId: "accounts" },
    selection: { entityId: "sales-record", entityType: "account" },
    requestedScopes: ["entity"],
  },
};
type Statement = {
  bind(...args: SQLInputValue[]): Statement;
  first(): Promise<Record<string, unknown> | null>;
  all(): Promise<{ success: true; results: Record<string, unknown>[] }>;
};
const restrict = () =>
  raw.exec(
    `UPDATE tenant_users SET metadata='{"domain_roles":{"version":1,"grants":{"sales":{"role":"revoked","decisionId":"decision","changedBy":"admin","changedAt":"2026-11-11T00:00:00Z"}}}}'`
  );
beforeEach(() => {
  vi.clearAllMocks();
  raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT,slug TEXT,plan TEXT,status TEXT,settings TEXT,metadata TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE tenant_users(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,email TEXT,name TEXT,role TEXT,status TEXT,metadata TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT,name TEXT,type TEXT,settings TEXT,created_at TEXT,updated_at TEXT);
    INSERT INTO tenants(id,name,slug,plan,status) VALUES('tenant-a','Tenant','tenant-a','free','active');
    INSERT INTO tenant_users(id,tenant_id,principal_id,email,role,status,metadata) VALUES('member-a','tenant-a','user-a','fixture@example.test','owner','active','{}');
    INSERT INTO workspaces(id,tenant_id,name) VALUES('workspace-a','tenant-a','Workspace');`);
  const statement = (sql: string, args: SQLInputValue[] = []): Statement => ({
    bind: (...values) => statement(sql, values),
    first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({ success: true, results: raw.prepare(sql).all(...args) }),
  });
  env = {
    DB: { prepare: (sql: string) => statement(sql) },
    CONTEXT_FETCH: { fetch: owner },
    CONTEXT_FETCH_ASSERTION_SECRET: "fixture-context-secret",
    EFFECTIVE_CONFIG_SHA: undefined,
  } as unknown as Env;
  identity.mockResolvedValue({
    userId: "user-a",
    email: "fixture@example.test",
    roles: ["owner"],
    tenantId: "tenant-a",
    membershipTenantIds: ["tenant-a"],
    needsTenantSelection: false,
  });
});
afterEach(() => {
  raw.close();
  vi.restoreAllMocks();
});
const query = () => new ProjectionCanvas({} as never, env).query(input);
it("preserves a real Canvas Context Fetch under explicitly absent legacy policy", async () => {
  expect(await query()).toMatchObject({ status: 200, body: { contextId: "retained-context" } });
  expect(owner).toHaveBeenCalledTimes(1);
});
it("denies a caller-selected Sales record at the real Canvas Context Fetch boundary", async () => {
  restrict();
  expect(await query()).toMatchObject({
    status: 409,
    body: { error: "domain_evidence_not_supported" },
  });
  expect(owner).not.toHaveBeenCalled();
});
it("suppresses Canvas context if a policy is installed during the actual owner call", async () => {
  owner.mockImplementationOnce(async () => {
    restrict();
    return Response.json({ contextId: "must-not-escape" });
  });
  expect(await query()).toMatchObject({
    status: 409,
    body: { error: "domain_evidence_not_supported" },
  });
  expect(owner).toHaveBeenCalledTimes(1);
});

it.each([
  ["/entity360/sales-record", "entity360"],
  ["/morning-context", "morningContext"],
  ["/inbox", "inbox"],
] as const)(
  "blocks unsupported %s through both HTTP and Canvas despite an allowed Finance selector",
  async (path, method) => {
    restrict();
    const reader = vi.spyOn(ProjectionEngine.prototype, method);
    const selectedPath = `${path}?projection=finance`;
    const response = await routeProjectionRequest(
      new Request(`https://gateway.spineworkspace.com/api/v1/projections${selectedPath}`),
      env,
      trusted
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "domain_evidence_not_supported" });
    expect(
      await new ProjectionCanvas({} as never, env).query({
        op: "projections",
        bearerToken: input.bearerToken,
        requestOrigin: "https://finance.spineworkspace.com",
        path: selectedPath,
      })
    ).toMatchObject({ status: 409, body: { error: "domain_evidence_not_supported" } });
    expect(reader).not.toHaveBeenCalled();
  }
);

it.each([
  ["/entity360/sales-record", "entity360"],
  ["/morning-context", "morningContext"],
  ["/inbox", "inbox"],
] as const)(
  "preserves controlled error handling for legacy %s owner failures",
  async (path, method) => {
    vi.spyOn(ProjectionEngine.prototype, method).mockRejectedValue(
      new Error("fixture_reader_unavailable")
    );
    const response = await routeProjectionRequest(
      new Request(
        `https://gateway.spineworkspace.com/api/v1/projections${path}?projection=finance`
      ),
      env,
      trusted
    );
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
  }
);
