import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * N6 regression (UAT new persona): `GET /api/v1/projections/compose/account-success`
 * for a brand-new tenant returned a Cloudflare HTML 500 ("Worker threw
 * exception" — runtime: "code had hung") because the Hyperdrive `pg` client was
 * cached per isolate and reused by a later request. Compose must answer JSON
 * on every request, and a hung dependency must become a JSON error.
 */
const pgState = vi.hoisted(() => ({
  clients: 0,
  ended: 0,
  hang: false,
}));

vi.mock("pg", () => {
  class Client {
    constructor() {
      pgState.clients += 1;
    }
    connect() {
      return pgState.hang ? new Promise<void>(() => undefined) : Promise.resolve();
    }
    query() {
      return Promise.resolve({ rows: [] });
    }
    end() {
      pgState.ended += 1;
      return Promise.resolve();
    }
  }
  return { Client, default: { Client } };
});

import { routeProjectionRequest, type AuthenticatedProjectionContext } from "./projections";
import type { Env } from "./index";

const newTenantOwner: AuthenticatedProjectionContext = {
  tenantId: "tenant-u3krnew",
  workspaceId: "ws-tenant-u3krnew",
  principalId: "U3KRnew",
  hostname: "app.spineworkspace.com",
  roleIds: ["owner"],
  departmentIds: ["account-success", "sales", "personal"],
  industryId: null,
  policySnapshotId: "membership-v1",
  permissions: ["common:read", "work:read", "context:read"],
  entitlements: ["account-success-workbench", "sales-workbench", "personal-workbench"],
  effectiveCapabilities: ["*"],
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

/** D1 for a tenant with no rows at all. */
function emptyD1(hang = false) {
  const settle = <T>(value: T) => (hang ? new Promise<T>(() => undefined) : Promise.resolve(value));
  const stmt = {
    all: () => settle({ results: [] as unknown[] }),
    first: () => settle(null),
    run: () => settle({ success: true }),
    bind() {
      return stmt;
    },
  };
  return { prepare: () => stmt };
}

const composeUrl =
  "https://gateway.test.spineworkspace.com/api/v1/projections/compose/account-success?view=accounts&projection=account-success";

beforeEach(() => {
  pgState.clients = 0;
  pgState.ended = 0;
  pgState.hang = false;
});

describe("N6 compose for a brand-new tenant", () => {
  it("answers JSON on consecutive requests with a request-scoped Hyperdrive client", async () => {
    const env = {
      DB: emptyD1(),
      HYPERDRIVE: { connectionString: "postgres://u:p@hyperdrive.local/db" },
    } as unknown as Env;

    for (let i = 0; i < 3; i += 1) {
      const response = await routeProjectionRequest(new Request(composeUrl), env, newTenantOwner);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("application/json");
      const body = (await response.json()) as Record<string, any>;
      expect(body.workbench?.tenant_id).toBe("tenant-u3krnew");
      expect(JSON.stringify(body)).not.toMatch(/demo-uat|iw-customer-zero/);
    }
    // Every client opened by a request is closed by that request.
    expect(pgState.clients).toBeGreaterThan(0);
    expect(pgState.ended).toBe(pgState.clients);
  });

  it("a never-settling dependency becomes a JSON 504, not a runtime-cancelled request", async () => {
    const env = {
      DB: emptyD1(true),
      PROJECTION_COMPOSE_DEADLINE_MS: "25",
    } as unknown as Env;
    const response = await routeProjectionRequest(new Request(composeUrl), env, newTenantOwner);
    expect(response.status).toBe(504);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    await expect(response.json()).resolves.toEqual({ error: "PROJECTION_TIMEOUT" });
  });

  it("a missing D1 table degrades to a JSON response with no internal detail", async () => {
    const env = {
      DB: {
        prepare() {
          throw new Error("D1_ERROR: no such table: tenant_spine_config");
        },
      },
    } as unknown as Env;
    const response = await routeProjectionRequest(new Request(composeUrl), env, newTenantOwner);
    expect([200, 500]).toContain(response.status);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    const body = (await response.json()) as Record<string, unknown>;
    if (response.status === 500) expect(body.error).toBe("Projection failed");
    expect(JSON.stringify(body)).not.toContain("tenant_spine_config");
  });
});
