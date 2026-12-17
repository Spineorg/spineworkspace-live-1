/**
 * Connector marketplace connection lifecycle — integration tests.
 *
 * These run the real worker against a real D1 (SQLite via Miniflare), so the
 * assertions are about durable rows and derived facts, not mocks. A passing
 * test here means connect, attestation and revoke actually changed stored state.
 *
 * The four facts are independent, and each one has exactly one owner:
 *   connected   <- the owning authority (service principal, `authorization`)
 *   executable  <- the Capability Fabric (service principal, `capability-resolution`)
 *   ingestible  <- authority-confirmed scopes
 *   persistent  <- the Spine writer (service principal, `persistence-readback`)
 * A tenant browser can request a reference and revoke, and nothing else.
 */

import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import worker from "./index";
import { ensureConnectionSchema } from "./connections";

let mf: Miniflare;
let db: D1Database;

const TENANT_A = "tenant-alpha";
const TENANT_B = "tenant-beta";
const ACTOR = "actor-owner-1";

const PRINCIPALS = {
  authorization: ["svc-authority"],
  "capability-resolution": ["svc-capability-fabric"],
  "persistence-readback": ["svc-spine-writer"],
};

const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

function call(
  path: string,
  init: {
    method?: string;
    tenant?: string | null;
    actor?: string | null;
    principal?: string | null;
    body?: unknown;
    env?: Record<string, unknown>;
  } = {}
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const tenant = init.tenant === undefined ? TENANT_A : init.tenant;
  const actor = init.actor === undefined ? ACTOR : init.actor;
  if (tenant) headers["x-tenant-id"] = tenant;
  if (actor) headers["x-actor-id"] = actor;
  if (init.principal) headers["x-service-principal"] = init.principal;

  return Promise.resolve(
    worker.fetch!(
      new Request(`https://marketplace.internal${path}`, {
        method: init.method ?? "GET",
        headers,
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      }),
      { DB: db, AUTHORITY_PRINCIPALS: JSON.stringify(PRINCIPALS), ...init.env } as never,
      ctx
    )
  );
}

function connectBody(overrides: Record<string, unknown> = {}) {
  return {
    provider: "hubspot",
    kind: "managed",
    displayName: "HubSpot Production",
    workspaceId: "workspace-1",
    transport: "native_oauth",
    custody: "integration-manager",
    requestedScopes: ["crm.objects.contacts.read", "crm.objects.deals.write"],
    consent: { consentedBy: ACTOR, policyVersion: "2026-11-01" },
    provenance: { source: "marketplace", installationId: "installation-1" },
    declaredCapabilities: [
      {
        capabilityId: "crm.contact.read",
        operation: "contacts.list",
        riskClass: "read",
        requiresApproval: false,
      },
    ],
    ...overrides,
  };
}

async function connect(overrides: Record<string, unknown> = {}) {
  const res = await call("/api/v1/marketplace/connections", {
    method: "POST",
    body: connectBody(overrides),
  });
  const body = (await res.json()) as any;
  return { res, body, connection: body.data };
}

async function confirmAuthority(
  connectionId: string,
  overrides: Record<string, unknown> = {}
) {
  const res = await call(`/api/v1/marketplace/connections/${connectionId}/authorization`, {
    method: "POST",
    principal: "svc-authority",
    body: {
      authority: "integration-manager",
      status: "active",
      health: "healthy",
      grantedScopes: ["crm.objects.contacts.read"],
      evidenceRef: "evidence://authority/hubspot/1",
      ...overrides,
    },
  });
  return { res, body: (await res.json()) as any };
}

async function resolveCapabilities(
  connectionId: string,
  routes: Array<{ capabilityId: string; operation: string; enabled: boolean }>
) {
  const res = await call(
    `/api/v1/marketplace/connections/${connectionId}/capability-resolution`,
    {
      method: "POST",
      principal: "svc-capability-fabric",
      body: {
        verifiedAt: "2026-11-05T09:00:00.000Z",
        source: "capability-fabric.resolution",
        routes,
      },
    }
  );
  return { res, body: (await res.json()) as any };
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    compatibilityDate: "2026-04-01",
    d1Databases: { DB: "connector-marketplace-test" },
  });
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await ensureConnectionSchema(db);
}, 60_000);

afterAll(async () => {
  await mf?.dispose();
});

describe("connect", () => {
  it("records a pending reference, not a connection", async () => {
    const { res, body, connection } = await connect();
    expect(res.status).toBe(201);
    expect(body.idempotent).toBe(false);
    expect(connection.connectionId).toMatch(/^cnn_/);
    expect(connection.tenantId).toBe(TENANT_A);
    expect(connection.owner.actorId).toBe(ACTOR);
    expect(connection.provenance.source).toBe("marketplace");
    expect(connection.provenance.installationId).toBe("installation-1");
    expect(connection.custody).toBe("integration-manager");
    expect(connection.sourceAuthority).toBe("external");

    // A browser cannot assert an authorization.
    expect(connection.authorizationStatus).toBe("pending");
    expect(connection.authority.confirmedAt).toBeNull();
    expect(connection.facts.connected.state).toBe("unknown");
    expect(connection.facts.connected.reason).toContain("has not confirmed");

    // Nor execution authority, nor ingestion permission.
    expect(connection.facts.executable.state).toBe("unknown");
    expect(connection.facts.ingestible.state).toBe("unknown");
    expect(connection.facts.persistent.state).toBe("unknown");

    // Declared capabilities are recorded as DISABLED hints.
    expect(connection.capabilityRoutes).toHaveLength(1);
    expect(connection.capabilityRoutes[0].enabled).toBe(false);

    // No grant exists yet: only the authority can create one.
    const grantCount = await db
      .prepare("SELECT COUNT(*) AS n FROM connector_grants WHERE connection_id = ?")
      .bind(connection.connectionId)
      .first<{ n: number }>();
    expect(grantCount?.n).toBe(0);

    const enabledRoutes = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM connector_capability_routes WHERE connection_id = ? AND enabled = 1"
      )
      .bind(connection.connectionId)
      .first<{ n: number }>();
    expect(enabledRoutes?.n).toBe(0);
  });

  it("rejects a browser that tries to assert granted scopes or enabled routes", async () => {
    const res = await call("/api/v1/marketplace/connections", {
      method: "POST",
      body: {
        ...connectBody({ displayName: "Escalation Attempt" }),
        grantedScopes: ["crm.objects.contacts.read"],
        capabilities: [{ capabilityId: "x", operation: "y", riskClass: "read", enabled: true }],
        authorizedConsumers: [{ kind: "host", ref: "web", label: "Web" }],
      },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toBe("invalid_request");
  });

  it("is idempotent on (tenant, provider, displayName)", async () => {
    const first = await connect({ displayName: "Idempotent Connector" });
    const second = await connect({ displayName: "Idempotent Connector" });

    expect(second.res.status).toBe(200);
    expect(second.body.idempotent).toBe(true);
    expect(second.connection.connectionId).toBe(first.connection.connectionId);
  });

  it("rejects a connect with no verified actor", async () => {
    const res = await call("/api/v1/marketplace/connections", {
      method: "POST",
      actor: null,
      body: connectBody({ displayName: "No Actor" }),
    });
    expect(res.status).toBe(401);
  });

  it("rejects a connect with no tenant", async () => {
    const res = await call("/api/v1/marketplace/connections", {
      method: "POST",
      tenant: null,
      body: connectBody({ displayName: "No Tenant" }),
    });
    expect(res.status).toBe(400);
  });
});

describe("authority attestation", () => {
  it("requires a configured service principal", async () => {
    const { connection } = await connect({ displayName: "Unconfigured Authority" });
    const res = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/authorization`,
      {
        method: "POST",
        principal: "svc-authority",
        env: { AUTHORITY_PRINCIPALS: undefined },
        body: {
          authority: "host",
          status: "active",
          grantedScopes: [],
          evidenceRef: "evidence://x",
        },
      }
    );
    expect(res.status).toBe(503);
  });

  it("refuses a tenant browser that presents no service principal", async () => {
    const { connection } = await connect({ displayName: "No Principal" });
    const res = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/authorization`,
      {
        method: "POST",
        body: {
          authority: "host",
          status: "active",
          grantedScopes: [],
          evidenceRef: "evidence://x",
        },
      }
    );
    expect(res.status).toBe(403);
  });

  it("makes the connection connected and creates the grant", async () => {
    const { connection } = await connect({ displayName: "Authority Confirmed" });
    const { res, body } = await confirmAuthority(connection.connectionId);
    expect(res.status).toBe(200);

    expect(body.data.authorizationStatus).toBe("active");
    expect(body.data.authority.kind).toBe("integration-manager");
    expect(body.data.authority.confirmedAt).toBeTruthy();
    expect(body.data.facts.connected.state).toBe("yes");
    // Authority-confirmed read scope permits ingestion.
    expect(body.data.facts.ingestible.state).toBe("yes");
    // Declared but unresolved: still not executable.
    expect(body.data.facts.executable.state).toBe("unknown");
    expect(body.data.facts.executable.reason).toContain("hints, not execution authority");

    const grants = await db
      .prepare("SELECT scopes, status FROM connector_grants WHERE connection_id = ?")
      .bind(connection.connectionId)
      .all<{ scopes: string; status: string }>();
    expect(grants.results).toHaveLength(1);
    expect(grants.results?.[0].status).toBe("active");
    expect(JSON.parse(grants.results![0].scopes)).toEqual(["crm.objects.contacts.read"]);
  });

  it("refuses scopes the tenant never requested", async () => {
    const { connection } = await connect({ displayName: "Scope Escalation" });
    const { res, body } = await confirmAuthority(connection.connectionId, {
      grantedScopes: ["crm.objects.contacts.read", "crm.objects.companies.write"],
    });
    expect(res.status).toBe(422);
    expect(body.error).toBe("scope_exceeds_request");
    expect(body.scopes).toEqual(["crm.objects.companies.write"]);
  });

  it("refuses to attest a revoked connection", async () => {
    const { connection } = await connect({ displayName: "Revoked Then Attested" });
    await call(`/api/v1/marketplace/connections/${connection.connectionId}/revoke`, {
      method: "POST",
      body: { reason: "closed" },
    });
    const { res } = await confirmAuthority(connection.connectionId);
    expect(res.status).toBe(409);
  });
});

describe("capability resolution", () => {
  it("makes a connected connection executable", async () => {
    const { connection } = await connect({ displayName: "Executable Case" });
    await confirmAuthority(connection.connectionId);

    const { res, body } = await resolveCapabilities(connection.connectionId, [
      { capabilityId: "crm.contact.read", operation: "contacts.list", enabled: true },
    ]);
    expect(res.status).toBe(200);
    expect(body.data.facts.executable.state).toBe("yes");
    expect(body.data.facts.executable.evidence?.source).toBe("capability-fabric.resolution");
  });

  it("reports connected-but-not-executable when the Fabric enables no route", async () => {
    const { connection } = await connect({
      provider: "notion",
      displayName: "Notion (no routes)",
      declaredCapabilities: [],
    });
    await confirmAuthority(connection.connectionId);

    const { body } = await resolveCapabilities(connection.connectionId, []);
    expect(body.data.facts.connected.state).toBe("yes");
    expect(body.data.facts.executable.state).toBe("no");
    expect(body.data.facts.executable.reason).toContain("installation is not execution authority");
  });
});

describe("revoke", () => {
  it("withdraws authorization, disables routes, and queues a projection invalidation", async () => {
    const { connection } = await connect({
      provider: "salesforce",
      displayName: "Salesforce Revoke Case",
    });
    await confirmAuthority(connection.connectionId);
    const resolved = await resolveCapabilities(connection.connectionId, [
      { capabilityId: "crm.contact.read", operation: "contacts.list", enabled: true },
    ]);
    expect(resolved.body.data.facts.executable.state).toBe("yes");

    await call(`/api/v1/marketplace/connections/${connection.connectionId}/consumers`, {
      method: "POST",
      body: { kind: "host", ref: "spineworkspace-web", label: "SpineWorkspace Web" },
    });

    const revoked = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/revoke`,
      { method: "POST", body: { reason: "Customer disconnected the integration" } }
    );
    expect(revoked.status).toBe(200);

    const { data: after } = (await revoked.json()) as any;
    expect(after.authorizationStatus).toBe("revoked");
    expect(after.revokedBy).toBe(ACTOR);
    expect(after.revokeReason).toBe("Customer disconnected the integration");
    expect(after.facts.connected.state).toBe("no");
    expect(after.facts.executable.state).toBe("unknown");
    expect(after.facts.ingestible.state).toBe("unknown");
    expect(after.grants.every((g: any) => g.status === "revoked")).toBe(true);
    expect(after.consumers.every((c: any) => c.status === "revoked")).toBe(true);
    expect(after.capabilityRoutes.every((r: any) => r.enabled === false)).toBe(true);

    // Capability state actually changed in storage.
    const enabledRoutes = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM connector_capability_routes WHERE connection_id = ? AND enabled = 1"
      )
      .bind(connection.connectionId)
      .first<{ n: number }>();
    expect(enabledRoutes?.n).toBe(0);

    // Projection state actually changed: pending invalidations were queued.
    const invalidations = await db
      .prepare(
        `SELECT reason, status FROM connector_projection_invalidations
          WHERE connection_id = ? AND tenant_id = ?
          ORDER BY created_at ASC`
      )
      .bind(connection.connectionId, TENANT_A)
      .all<{ reason: string; status: string }>();
    const reasons = (invalidations.results ?? []).map((r) => r.reason);
    expect(reasons).toContain("connection.reference_requested");
    expect(reasons).toContain("connection.authorization.active");
    expect(reasons).toContain("connection.revoked");
    expect((invalidations.results ?? []).every((r) => r.status === "pending")).toBe(true);

    // Audit trail records the whole lifecycle.
    const events = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/events`
    );
    const { data: eventRows } = (await events.json()) as any;
    const types = eventRows.map((e: any) => e.eventType);
    expect(types).toContain("connection.reference_requested");
    expect(types).toContain("connection.authorization.confirmed");
    expect(types).toContain("connection.revoked");
  });

  it("is idempotent on an already-revoked connection", async () => {
    const { connection } = await connect({
      provider: "zendesk",
      displayName: "Zendesk Double Revoke",
    });

    await call(`/api/v1/marketplace/connections/${connection.connectionId}/revoke`, {
      method: "POST",
      body: { reason: "first" },
    });
    const second = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/revoke`,
      { method: "POST", body: { reason: "second" } }
    );
    expect(second.status).toBe(200);
    const { idempotent, data } = (await second.json()) as any;
    expect(idempotent).toBe(true);
    expect(data.revokeReason).toBe("first");
  });

  it("refuses to authorize a consumer on a revoked connection", async () => {
    const { connection } = await connect({
      provider: "slack",
      displayName: "Slack Revoked Consumer",
    });
    await call(`/api/v1/marketplace/connections/${connection.connectionId}/revoke`, {
      method: "POST",
      body: { reason: "closed" },
    });

    const res = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/consumers`,
      { method: "POST", body: { kind: "agent", ref: "agent-1", label: "Agent One" } }
    );
    expect(res.status).toBe(409);
  });
});

describe("tenant isolation", () => {
  it("hides another tenant's connection from reads, lists, and revocation", async () => {
    const { connection } = await connect({
      provider: "github",
      displayName: "GitHub Tenant A Only",
    });
    await confirmAuthority(connection.connectionId);

    const read = await call(`/api/v1/marketplace/connections/${connection.connectionId}`, {
      tenant: TENANT_B,
    });
    expect(read.status).toBe(404);

    const list = await call("/api/v1/marketplace/connections", { tenant: TENANT_B });
    const { data: tenantBConnections } = (await list.json()) as any;
    expect(
      tenantBConnections.some((c: any) => c.connectionId === connection.connectionId)
    ).toBe(false);

    const revoke = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/revoke`,
      { method: "POST", tenant: TENANT_B, body: { reason: "cross-tenant attempt" } }
    );
    expect(revoke.status).toBe(404);

    // Tenant B cannot attest it either.
    const attest = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/authorization`,
      {
        method: "POST",
        tenant: TENANT_B,
        principal: "svc-authority",
        body: {
          authority: "host",
          status: "active",
          grantedScopes: [],
          evidenceRef: "evidence://x",
        },
      }
    );
    expect(attest.status).toBe(404);

    // Tenant A's connection is untouched.
    const stillThere = await call(`/api/v1/marketplace/connections/${connection.connectionId}`);
    const { data: after } = (await stillThere.json()) as any;
    expect(after.authorizationStatus).toBe("active");
    expect(after.facts.connected.state).toBe("yes");
  });

  it("does not leak another tenant's projection invalidations", async () => {
    const res = await call("/api/v1/marketplace/projection-invalidations", {
      tenant: TENANT_B,
    });
    const { data } = (await res.json()) as any;
    expect(data.every((row: any) => row.tenantId === TENANT_B)).toBe(true);
  });
});

describe("persistence readback", () => {
  it("only reports persistent after an independent readback", async () => {
    const { connection } = await connect({
      provider: "stripe",
      displayName: "Stripe Readback Case",
    });
    expect(connection.facts.persistent.state).toBe("unknown");

    const readback = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/readback`,
      {
        method: "POST",
        principal: "svc-spine-writer",
        body: {
          verifiedAt: "2026-11-05T09:00:00.000Z",
          recordCount: 42,
          source: "spine-store.readback",
        },
      }
    );
    expect(readback.status).toBe(200);
    const { data: after } = (await readback.json()) as any;
    expect(after.facts.persistent.state).toBe("yes");
    expect(after.facts.persistent.reason).toContain("42");
    expect(after.facts.persistent.evidence?.source).toBe("spine-store.readback");
  });

  it("reports persistent=no when readback finds no landed records", async () => {
    const { connection } = await connect({
      provider: "xero",
      displayName: "Xero Empty Readback",
    });

    const readback = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/readback`,
      {
        method: "POST",
        principal: "svc-spine-writer",
        body: {
          verifiedAt: "2026-11-05T09:00:00.000Z",
          recordCount: 0,
          source: "spine-store.readback",
        },
      }
    );
    const { data: after } = (await readback.json()) as any;
    expect(after.facts.persistent.state).toBe("no");
  });

  it("refuses a readback from a tenant browser", async () => {
    const { connection } = await connect({
      provider: "asana",
      displayName: "Asana Unauthorized Readback",
    });
    const res = await call(
      `/api/v1/marketplace/connections/${connection.connectionId}/readback`,
      {
        method: "POST",
        body: {
          verifiedAt: "2026-11-05T09:00:00.000Z",
          recordCount: 5,
          source: "spine-store.readback",
        },
      }
    );
    expect(res.status).toBe(403);
  });
});
