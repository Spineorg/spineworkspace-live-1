import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { SpineConnection } from "@spineworkspace/contracts";
import { intentBroker, listConnections, routeConnectionRegistry } from "./connection-registry";

const T = "2026-11-12T10:00:00.000Z";
const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function d1(raw: DatabaseSync) {
  return {
    prepare(sql: string) {
      return {
        bind(...args: Array<string | number | null>) {
          return {
            async first() { return raw.prepare(sql).get(...args) ?? null; },
            async all() { return { success: true, results: raw.prepare(sql).all(...args) }; },
          };
        },
      };
    },
  } as unknown as D1Database;
}

function migrate(raw: DatabaseSync, files: string[]) {
  for (const file of files) raw.exec(readFileSync(new NodeURL(`../../../sql-migrations/d1/${file}`, import.meta.url), "utf8"));
}

function seeded() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  migrate(raw, ["031_managed_connection_intents.sql", "017_tenant_connections_single_home.sql", "036_connection_authorization_fail_closed.sql",
    "039_mcp_discovery.sql", "041_organization_installations.sql"]);
  const install = raw.prepare(`INSERT INTO organization_installations (id, tenant_id, workspace_id, provider_key, connector_uid, installation_id,
      source, bound_by_actor_id, updated_by_actor_id, enabled, version, last_run_status, last_completed_at, created_at, updated_at)
    VALUES (?, ?, ?, 'github', 'github/example', ?, 'operator_installation', 'admin-1', 'admin-1', ?, ?, ?, ?, ?, ?)`);
  install.run("inst-a", "tenant-a", "ws-a", "100", 1, 1, "completed", T, T, T);
  install.run("inst-b", "tenant-a", "ws-b", "200", 1, 1, "never_run", null, T, T);
  install.run("inst-other", "tenant-b", "ws-a", "300", 0, 2, "completed", T, T, T);
  const intent = raw.prepare(`INSERT INTO managed_connection_intents (id, tenant_id, workspace_id, owner_actor_id, provider_key,
      configuration_version, environment, enabled, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'production', ?, 1, ?, ?)`);
  intent.run("int-notion-1", "tenant-a", "ws-a", "user-1", "notion", "notion-mcp-v1", 1, T, T);
  intent.run("int-hubspot-1", "tenant-a", "ws-a", "user-1", "hubspot", "hubspot-nango-personal-v1", 1, T, T);
  intent.run("int-notion-2", "tenant-a", "ws-a", "user-2", "notion", "notion-mcp-v1", 1, T, T);
  intent.run("int-composio-1", "tenant-a", "ws-a", "user-1", "composio:slack", `composio-personal-v1:${"a".repeat(64)}`, 1, T, T);
  const connection = raw.prepare(`INSERT INTO tenant_connections (id, tenant_id, workspace_id, connector_id, connection_type, provider,
      granted_scopes, status, owner_actor_id, authorization_status, last_checked_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  connection.run("nango:github:tenant-a", "tenant-a", "ws-a", "github", "oauth2", "github", '["repo"]', "healthy", null, "active", T, T, T);
  connection.run("grant-1", "tenant-a", "ws-a", "hubspot", "hubspot", "hubspot", '["crm.objects.companies.read"]', "healthy", "user-1", "active", "2026-11-12T11:00:00.000Z", T, T);
  connection.run("grant-2", "tenant-a", "ws-a", "hubspot", "hubspot", "hubspot", '["crm.objects.companies.read"]', "healthy", "user-2", "active", T, T, T);
  connection.run("host-1", "tenant-a", "ws-a", "host:grok", "host", "gmail", "[]", "healthy", "user-1", "active", T, T, T);
  connection.run("legacy-revoked", "tenant-a", "ws-a", "slack", "oauth2", "slack", "[]", "revoked", null, "revoked", null, T, T);
  connection.run("other-tenant", "tenant-b", "ws-a", "github", "oauth2", "github", "[]", "healthy", null, "active", T, T, T);
  raw.prepare(`INSERT INTO tenant_mcp_servers (id, tenant_id, name, server_url, status, created_by, created_at, updated_at)
    VALUES (?, 'tenant-a', ?, ?, 'active', 'admin-1', ?, ?)`).run("srv-1", "linear-mcp", "https://internal.example.test/mcp", T, T);
  raw.prepare(`INSERT INTO tenant_mcp_servers (id, tenant_id, name, server_url, status, created_by, created_at, updated_at)
    VALUES (?, 'tenant-a', ?, ?, 'active', 'admin-1', ?, ?)`).run("srv-2", "paused-mcp", "https://paused.example.test/mcp", T, T);
  const inventory = raw.prepare(`INSERT INTO workspace_mcp_inventory (tenant_id, workspace_id, server_id, revision, state, requested_by,
      next_attempt_at, reviewed_at, created_at, updated_at) VALUES ('tenant-a', 'ws-a', ?, ?, ?, 'admin-1', ?, ?, ?, ?)`);
  inventory.run("srv-1", 3, "active", T, T, T, T);
  inventory.run("srv-2", 1, "paused", T, null, T, T);
  return { raw, db: d1(raw) };
}

const byId = (connections: readonly SpineConnection[]) => Object.fromEntries(connections.map((item) => [item.id, item]));

describe("unified connection registry", () => {
  it("presents every class with explicit ownership, subject and broker", async () => {
    const { db } = seeded();
    const { connections, sources } = await listConnections(db, { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-1" });
    expect(sources).toEqual({ organization_installation: "available", managed_intent: "available", tenant_connection: "available", mcp_server: "available" });
    const view = byId(connections);
    expect(Object.keys(view).sort()).toEqual([
      "managed_intent:int-composio-1", "managed_intent:int-hubspot-1", "managed_intent:int-notion-1", "mcp_server:srv-1", "mcp_server:srv-2",
      "organization_installation:inst-a", "tenant_connection:host-1", "tenant_connection:legacy-revoked",
      "tenant_connection:nango:github:tenant-a",
    ]);
    expect(view["organization_installation:inst-a"]).toMatchObject({
      ownershipMode: "platform_managed", subject: "organization", broker: "vercel_connect", status: "active",
      verification: "readback", credentialReference: { broker: "vercel_connect", reference: "github/example", installationId: "100" },
      delegationReference: null,
    });
    expect(view["managed_intent:int-notion-1"]).toMatchObject({
      ownershipMode: "platform_managed", subject: "user", broker: "vercel_connect", status: "pending", verification: "runtime",
    });
    expect(view["managed_intent:int-composio-1"]).toMatchObject({
      ownershipMode: "platform_managed", subject: "user", broker: "composio", status: "pending",
      verification: "runtime", credentialReference: { broker: "composio" },
    });
    // The personal company grant is evidence for the owner's HubSpot intent, not a second connection.
    expect(view["managed_intent:int-hubspot-1"]).toMatchObject({
      broker: "nango", status: "active", verification: "readback", lastVerifiedAt: "2026-11-12T11:00:00.000Z",
      grantedScopes: ["crm.objects.companies.read"],
    });
    expect(view["tenant_connection:nango:github:tenant-a"]).toMatchObject({ subject: "organization", broker: "nango", status: "active", grantedScopes: ["repo"] });
    expect(view["tenant_connection:host-1"]).toMatchObject({
      ownershipMode: "host_managed", broker: "host", subject: "user", credentialReference: null, delegationReference: "host:grok",
    });
    expect(view["tenant_connection:legacy-revoked"].status).toBe("revoked");
    expect(view["mcp_server:srv-1"]).toMatchObject({ ownershipMode: "host_managed", subject: "organization", status: "active", providerKey: "mcp:linear-mcp" });
    expect(view["mcp_server:srv-2"].status).toBe("disabled");
  });

  it("never shows another user's personal connections or another tenant's data", async () => {
    const { db } = seeded();
    const forUser2 = byId((await listConnections(db, { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-2" })).connections);
    expect(forUser2["managed_intent:int-notion-2"]).toBeDefined();
    expect(forUser2["managed_intent:int-notion-1"]).toBeUndefined();
    expect(forUser2["managed_intent:int-composio-1"]).toBeUndefined();
    expect(forUser2["managed_intent:int-hubspot-1"]).toBeUndefined();
    expect(forUser2["tenant_connection:host-1"]).toBeUndefined();
    // user-2's grant has no visible intent to attach to, so it stays a user-owned row for user-2 only.
    expect(forUser2["tenant_connection:grant-2"]).toMatchObject({ subject: "user", actorId: "user-2" });
    const otherWorkspace = await listConnections(db, { tenantId: "tenant-a", workspaceId: "ws-b", actorId: "user-1" });
    expect(otherWorkspace.connections.map((item) => item.id)).toEqual(["organization_installation:inst-b"]);
    const otherTenant = await listConnections(db, { tenantId: "tenant-b", workspaceId: "ws-a", actorId: "user-1" });
    expect(otherTenant.connections.map((item) => item.id).sort()).toEqual(["organization_installation:inst-other", "tenant_connection:other-tenant"]);
    expect(byId(otherTenant.connections)["organization_installation:inst-other"].status).toBe("disabled");
  });

  it("never returns server URLs or credential material", async () => {
    const { db } = seeded();
    const body = JSON.stringify(await listConnections(db, { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-1" }));
    expect(body).not.toContain("https://internal.example.test");
    expect(body).not.toContain("server_url");
    expect(body).not.toMatch(/token|secret/i);
  });

  it("reports unreadable sources instead of treating them as empty", async () => {
    const raw = new DatabaseSync(":memory:");
    databases.push(raw);
    migrate(raw, ["031_managed_connection_intents.sql"]);
    const result = await listConnections(d1(raw), { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-1" });
    expect(result).toEqual({
      connections: [],
      sources: { organization_installation: "unavailable", managed_intent: "available", tenant_connection: "unavailable", mcp_server: "unavailable" },
    });
  });

  it("maps brokers from configuration and refuses non-GET or a missing store", async () => {
    expect(intentBroker("notion", "notion-mcp-v1")).toBe("vercel_connect");
    expect(intentBroker("hubspot", "hubspot-nango-personal-v1")).toBe("nango");
    expect(intentBroker("nango:salesforce", "nango-personal-v1:abc")).toBe("nango");
    expect(intentBroker("composio:slack", `composio-personal-v1:${"a".repeat(64)}`)).toBe("composio");
    expect(intentBroker("slack", `composio-personal-v1:${"a".repeat(64)}`)).toBe("composio");
    expect(intentBroker("other", "other-v1")).toBe("legacy");
    const scope = { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-1" };
    expect((await routeConnectionRegistry(new Request("https://gateway.test/api/v1/connections", { method: "POST" }), {} as D1Database, scope)).status).toBe(405);
    expect((await routeConnectionRegistry(new Request("https://gateway.test/api/v1/connections"), undefined, scope)).status).toBe(503);
    const { db } = seeded();
    const ok = await routeConnectionRegistry(new Request("https://gateway.test/api/v1/connections"), db, scope);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("durable revocation evidence on registry rows", () => {
  const report = (outcomes: Record<string, number>, accountsWithCredentials: number, extra: Record<string, unknown> = {}) => ({
    state: "not_connected",
    broker: { accountsFound: accountsWithCredentials, accountsDeleted: accountsWithCredentials, remaining: 0, verifiedAt: "2026-11-23T06:00:02.000Z" },
    provider: {
      accountsWithCredentials,
      outcomes: { revoked: 0, already_revoked: 0, incomplete: 0, unsupported: 0, not_revokable: 0, failed: 0, not_applicable: 0, ...outcomes },
      deletedByOutcome: { revoked: 0, already_revoked: 0, incomplete: 0, unsupported: 0, not_revokable: 0, failed: 0, not_applicable: 0, ...outcomes },
      jobsRequested: accountsWithCredentials,
      tokensRevoked: outcomes.revoked ? ["access_token", "refresh_token"] : [],
      reportedAt: outcomes.revoked ? "2026-11-23T06:00:01.000Z" : null,
      ...extra,
    },
  });
  function withRevocations() {
    const { raw } = seeded();
    migrate(raw, ["044_managed_connection_revocations.sql"]);
    // The revocation closed the Composio intent: disabled, version moved to 2.
    raw.prepare("UPDATE managed_connection_intents SET enabled = 0, version = 2 WHERE id = 'int-composio-1'").run();
    return raw;
  }
  const insert = (raw: DatabaseSync, values: { id: string; intent: string; version: number; owner?: string; state: string; report: unknown; failure?: string | null; expires?: string; completed?: string | null; prior?: unknown }) =>
    raw.prepare(`INSERT INTO managed_connection_revocations (id, intent_id, intent_version, tenant_id, workspace_id, owner_actor_id, state, report,
        started_at, expires_at, completed_at, updated_at) VALUES (?, ?, ?, 'tenant-a', 'ws-a', ?, ?, ?, '2026-11-23T06:00:00.000Z', ?, ?, '2026-11-23T06:00:02.000Z')`)
      .run(values.id, values.intent, values.version, values.owner ?? "user-1", values.state,
        JSON.stringify({ correlationId: `corr-${values.id}`, report: values.report, failure: values.failure ?? null, prior: values.prior ?? null }),
        values.expires ?? "2026-11-23T06:02:00.000Z", values.completed === undefined ? "2026-11-23T06:00:02.000Z" : values.completed);
  const composio = async (raw: DatabaseSync, actorId = "user-1") =>
    (await listConnections(d1(raw), { tenantId: "tenant-a", workspaceId: "ws-a", actorId })).connections.find((c) => c.id === "managed_intent:int-composio-1");

  it("serves Composio-reported provider revocation as broker_reported, never verified", async () => {
    const raw = withRevocations();
    insert(raw, { id: "rev-1", intent: "int-composio-1", version: 2, state: "revoked", report: report({ revoked: 1 }, 1) });
    const row = await composio(raw);
    expect(row?.status).toBe("disabled");
    expect(row?.revocation).toMatchObject({
      contract: "connection-revocation-evidence",
      contractVersion: 1,
      connectionId: "managed_intent:int-composio-1",
      intentVersion: 2,
      revocationId: "rev-1",
      correlationId: "corr-rev-1",
      spine: { execution: "disabled" },
      broker: { state: "disconnected", verifiedBy: "readback", remaining: 0 },
      provider: { state: "broker_reported", source: "composio_native_revoke", reportedRevoked: 1, verifiedAt: null },
      verification: { source: "gateway_revocation_record" },
    });
  });

  it.each([
    [report({ revoked: 1, failed: 1 }, 2), "partial", "composio_native_revoke"],
    [report({ unsupported: 1 }, 1), "unsupported", "composio_native_revoke"],
    [report({ failed: 1 }, 1), "requested", "composio_revoke_job"],
    [report({ failed: 1 }, 1, { jobsRequested: 0 }), "unconfirmed", "none"],
  ])("maps each provider outcome honestly (%#)", async (value, state, source) => {
    const raw = withRevocations();
    insert(raw, { id: "rev-1", intent: "int-composio-1", version: 2, state: "revoked", report: value });
    expect((await composio(raw))?.revocation?.provider).toMatchObject({ state, source });
  });

  it("shows a running revocation as revocation_pending, and an expired one as closed but unconfirmed", async () => {
    const raw = withRevocations();
    insert(raw, { id: "rev-1", intent: "int-composio-1", version: 2, state: "pending", report: null, expires: "2999-01-01T00:00:00.000Z", completed: null });
    expect((await composio(raw))?.revocation).toMatchObject({
      spine: { execution: "revocation_pending" },
      broker: { state: "unconfirmed", verifiedBy: "none" },
      provider: { state: "unconfirmed" },
      completedAt: null,
    });
    raw.prepare("UPDATE managed_connection_revocations SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    expect((await composio(raw))?.revocation).toMatchObject({ spine: { execution: "disabled" }, broker: { state: "unconfirmed" }, completedAt: null });
  });

  it("does not attach evidence for an older version, another person, or a generic readback", async () => {
    const raw = withRevocations();
    // A revocation of version 2, after which the person reconnected (version 3, enabled).
    insert(raw, { id: "rev-old", intent: "int-composio-1", version: 2, state: "revoked", report: report({ revoked: 1 }, 1) });
    raw.prepare("UPDATE managed_connection_intents SET enabled = 1, version = 3 WHERE id = 'int-composio-1'").run();
    expect((await composio(raw))?.revocation).toBeUndefined();
    // Another person's view never carries this person's evidence.
    const all = (await listConnections(d1(raw), { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-2" })).connections;
    expect(all.some((c) => c.revocation)).toBe(false);
    // A revoked tenant connection with a readback is not revocation evidence.
    const legacy = (await listConnections(d1(raw), { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-1" })).connections.find((c) => c.id.endsWith("legacy-revoked"));
    expect(legacy?.status).toBe("revoked");
    expect(legacy?.revocation).toBeUndefined();
  });

  it("counts the whole removal: an earlier unrevoked deletion keeps a retry from reading as broker_reported", async () => {
    const raw = withRevocations();
    const none = { revoked: 0, already_revoked: 0, incomplete: 0, unsupported: 0, not_revokable: 0, failed: 0, not_applicable: 0 };
    insert(raw, {
      id: "rev-2", intent: "int-composio-1", version: 2, state: "revoked",
      report: report({ already_revoked: 1 }, 1, { tokensRevoked: [], reportedAt: null }),
      prior: { attempts: 1, unaccounted: 0, deletedByOutcome: { ...none, failed: 1 }, jobsRequested: 1, tokensRevoked: ["access_token"], reportedAt: "2026-11-23T05:59:00.000Z" },
    });
    expect((await composio(raw))?.revocation).toMatchObject({
      attempts: 2,
      unaccountedAttempts: 0,
      broker: { state: "disconnected", accountsFound: 2, accountsDeleted: 2 },
      provider: { state: "partial", accountsWithCredentials: 2, reportedRevoked: 1, failed: 1, jobsRequested: 2, tokensRevoked: ["access_token"] },
    });
  });

  it("never reads as broker_reported while an earlier attempt's work is unknown", async () => {
    const raw = withRevocations();
    const none = { revoked: 0, already_revoked: 0, incomplete: 0, unsupported: 0, not_revokable: 0, failed: 0, not_applicable: 0 };
    insert(raw, {
      id: "rev-2", intent: "int-composio-1", version: 2, state: "revoked", report: report({ revoked: 1 }, 1),
      prior: { attempts: 1, unaccounted: 1, deletedByOutcome: none, jobsRequested: 0, tokensRevoked: [], reportedAt: null },
    });
    expect((await composio(raw))?.revocation).toMatchObject({ attempts: 2, unaccountedAttempts: 1, provider: { state: "unconfirmed" } });
  });

  it("never attaches evidence for a version newer than the row it was listed with", async () => {
    // Codex on #841: a removal can start between the intent read and the revocation read.
    const raw = withRevocations();
    raw.prepare("UPDATE managed_connection_intents SET enabled = 1, version = 2 WHERE id = 'int-composio-1'").run();
    const racing = {
      prepare(sql: string) {
        if (sql.includes("FROM managed_connection_revocations r")) {
          // The removal begins now: the intent moves to version 3 with a pending claim for it.
          raw.prepare("UPDATE managed_connection_intents SET enabled = 0, version = 3 WHERE id = 'int-composio-1'").run();
          insert(raw, { id: "rev-new", intent: "int-composio-1", version: 3, state: "pending", report: null, expires: "2999-01-01T00:00:00.000Z", completed: null });
        }
        return d1(raw).prepare(sql);
      },
    } as unknown as D1Database;
    const row = (await listConnections(racing, { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-1" })).connections.find((c) => c.id === "managed_intent:int-composio-1");
    // The row is the version-2 snapshot; the version-3 evidence does not describe it.
    expect(row).toMatchObject({ version: 2, status: "pending" });
    expect(row?.revocation).toBeUndefined();
  });

  it("attaches nothing for an unreadable stored record and still lists the connection", async () => {
    const raw = withRevocations();
    insert(raw, { id: "rev-1", intent: "int-composio-1", version: 2, state: "revoked", report: { state: "not_connected" } });
    const row = await composio(raw);
    expect(row).toBeDefined();
    expect(row?.revocation).toBeUndefined();
  });

  it("lists connections without evidence when the revocation record cannot be read", async () => {
    const { raw } = seeded();
    const row = (await listConnections(d1(raw), { tenantId: "tenant-a", workspaceId: "ws-a", actorId: "user-1" })).connections.find((c) => c.id === "managed_intent:int-composio-1");
    expect(row).toBeDefined();
    expect(row?.revocation).toBeUndefined();
  });
});
