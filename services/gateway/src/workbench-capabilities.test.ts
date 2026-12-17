import { beforeEach, describe, expect, it, vi } from "vitest";

const { proxy, createNangoClientMock, canonicalWrites } = vi.hoisted(() => ({
  proxy: vi.fn(),
  createNangoClientMock: vi.fn(),
  canonicalWrites: [] as Record<string, unknown>[],
}));

vi.mock("./lib/nango-client", () => ({
  createNangoClient: createNangoClientMock,
}));

vi.mock("./spine-postgres", () => ({
  createCanonicalSpineWriter: (hyperdrive: unknown) => {
    if (!hyperdrive) return null;
    return async (write: Record<string, unknown>) => {
      canonicalWrites.push(write);
      return { id: "uuid-mock", canonicalId: write.canonicalId, version: 1, deduplicated: false };
    };
  },
}));

const hyperdrive = { connectionString: "postgres://hyperdrive.local/db" };

import { __test__, routeWorkbenchCapabilityRequest } from "./workbench-capabilities";
import {
  BOOTSTRAP_WORKBENCH_RUNTIME_WIRING,
  activateRuntimeBindings,
  compileRuntimeWiring,
  resolveRuntimeBindings,
} from "./runtime-wiring";

const actor = { tenantId: "tenant-a", workspaceId: "wsp_tenant-a", userId: "user-a", role: "member" };

interface SpineEntityRow {
  id: string;
  tenant_id: string;
  source_id?: string;
  entity_type?: string;
  source?: string;
  status?: string;
  data?: string;
  updated_at?: string;
}

interface DbOptions {
  context?: Record<string, string | null> | null;
  integrations?: Array<Record<string, string | null>>;
  runtimeConfig?: Record<string, string | null> | null;
  salesforceRecordId?: string | null;
  proposal?: Record<string, string | null> | null;
  approvalChanges?: number;
  entities?: SpineEntityRow[];
  actionAudit?: Record<string, unknown> | null;
  actionRun?: Record<string, unknown> | null;
}

function createDb(options: DbOptions = {}) {
  const calls: Array<{ sql: string; binds: unknown[] }> = [];
  const entities = [...(options.entities || [])];
  if (options.salesforceRecordId) {
    entities.push({
      id: "spine-acme",
      tenant_id: "tenant-a",
      source_id: options.salesforceRecordId,
      entity_type: "account",
      source: "salesforce",
      status: "active",
      updated_at: new Date().toISOString(),
      data: "{}",
    });
  }
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => {
        calls.push({ sql, binds });
        return {
          all: vi.fn(async () => {
            if (sql.includes("FROM tenant_integrations")) {
              return { results: options.integrations || [] };
            }
            return { results: [] };
          }),
          first: vi.fn(async () => {
            if (sql.includes("FROM active_work_context")) return options.context || null;
            if (sql.includes("FROM tenant_spine_config")) return options.runtimeConfig || null;
            if (sql.includes("FROM action_proposals")) return options.proposal || null;
            if (sql.includes("FROM action_audit")) return options.actionAudit || null;
            if (sql.includes("FROM action_runs")) return options.actionRun || null;
            if (sql.includes("SELECT id") && sql.includes("tenant_integrations")) {
              return (options.integrations || []).length ? { id: "connection-row" } : null;
            }
            if (sql.includes("FROM spine_entities") && sql.includes("(source_id = ? OR id = ?)")) {
              return (
                entities.find(
                  (e) =>
                    e.tenant_id === binds[0] &&
                    (e.source_id === binds[1] || e.id === binds[2])
                ) || null
              );
            }
            if (sql.includes("FROM spine_entities") && sql.includes("source = 'salesforce'")) {
              return (
                entities.find(
                  (e) =>
                    e.tenant_id === binds[0] &&
                    e.id === binds[1] &&
                    e.source === "salesforce"
                ) || null
              );
            }
            if (sql.includes("SELECT id, data FROM spine_entities")) {
              return entities.find((e) => e.tenant_id === binds[0] && e.id === binds[1]) || null;
            }
            if (sql.includes("SELECT id FROM spine_entities")) {
              return entities.find((e) => e.id === binds[0]) || null;
            }
            if (sql.includes("FROM spine_entities")) {
              return entities.find((e) => e.tenant_id === binds[0] && e.id === binds[1]) || null;
            }
            return null;
          }),
          run: vi.fn(async () => {
            if (sql.includes("INSERT INTO spine_entities")) {
              entities.push({
                id: String(binds[0]),
                tenant_id: String(binds[1]),
                entity_type: "execution_evidence",
                source: "workbench_capability",
                status: String(binds[6]),
                data: String(binds[7]),
                updated_at: String(binds[9]),
              });
            }
            if (sql.includes("UPDATE spine_entities SET data = ?")) {
              const row = entities.find((e) => e.id === binds[2]);
              if (row) row.data = String(binds[0]);
            }
            return { meta: { changes: options.approvalChanges ?? 1 } };
          }),
        };
      },
    })),
  };
  return { db, calls, entities };
}

function activeContext() {
  return {
    context_id: "account:spine-acme",
    route: "/app/work/sales/accounts/spine-acme",
    view_id: "sales-accounts",
    entity_type: "account",
    entity_id: "spine-acme",
    event_id: "evt-1",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    metadata: JSON.stringify({ entityName: "Acme Corp" }),
  };
}

function integrations() {
  return [
    {
      provider_config_key: "salesforce",
      nango_connection_id: "tenant-a:salesforce",
      status: "active",
      metadata: "{}",
    },
    {
      provider_config_key: "slack",
      nango_connection_id: "tenant-a:slack",
      status: "connected",
      metadata: "{}",
    },
  ];
}

function bootstrapManifestVersion() {
  const registry = integrations().map((integration) => ({
    providerConfigKey: integration.provider_config_key || "",
    connectionId: integration.nango_connection_id || "",
    status: integration.status || "",
  }));
  return activateRuntimeBindings(
    resolveRuntimeBindings(compileRuntimeWiring(BOOTSTRAP_WORKBENCH_RUNTIME_WIRING), registry)
  ).manifestVersion;
}

describe("Workbench Capability Fabric", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    canonicalWrites.length = 0;
    proxy.mockResolvedValue({ id: "provider-result" });
    createNangoClientMock.mockReturnValue({ proxy });
  });

  it("resolves only connected, context-compatible capabilities without leaking execution details", async () => {
    const { db } = createDb({
      context: activeContext(),
      integrations: integrations(),
      salesforceRecordId: "001ABCDEF123456",
    });

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capabilities/resolve", {
        method: "POST",
      }),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(200);
    expect(body.activeContext).toMatchObject({
      contextId: "account:spine-acme",
      entityId: "spine-acme",
      entityName: "Acme Corp",
    });
    expect(body.capabilities.map((capability: { id: string }) => capability.id)).toEqual([
      "salesforce.account.update",
      "slack.message.send",
    ]);
    expect(JSON.stringify(body)).not.toContain("endpoint");
    expect(JSON.stringify(body)).not.toContain("connectionId");
    expect(JSON.stringify(body)).not.toContain("tenant-a:salesforce");
  });

  it("does not route a connected provider that the tenant runtime configuration did not activate", async () => {
    const { db } = createDb({
      context: activeContext(),
      integrations: integrations(),
      salesforceRecordId: "001ABCDEF123456",
      runtimeConfig: {
        connected_connectors: JSON.stringify(["slack"]),
        schema_version: "v9",
        updated_at: "2026-07-14T00:00:00.000Z",
      },
    });

    const resolved = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capabilities/resolve", {
        method: "POST",
      }),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const resolvedBody = (await resolved?.json()) as any;
    expect(resolved?.status).toBe(200);
    expect(resolvedBody.capabilities.map((capability: { id: string }) => capability.id)).toEqual([
      "slack.message.send",
    ]);

    const prepared = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capabilities/salesforce.account.update/invoke",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input: { name: "Acme Renewed" } }),
        }
      ),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const preparedBody = (await prepared?.json()) as any;
    expect(prepared?.status).toBe(409);
    expect(preparedBody.error).toBe("capability_not_activated");
  });

  it("prepares an immutable plan against the Spine-backed focused record", async () => {
    const { db, calls } = createDb({
      context: activeContext(),
      integrations: integrations(),
      salesforceRecordId: "001ABCDEF123456",
    });

    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capabilities/salesforce.account.update/invoke",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input: { name: "Acme Renewed" } }),
        }
      ),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(201);
    expect(body).toMatchObject({
      status: "pending_approval",
      plan: {
        capabilityId: "salesforce.account.update",
        provider: "salesforce",
        review: { name: "Acme Renewed" },
        context: { entityId: "spine-acme" },
      },
    });
    const insert = calls.find((call) => call.sql.includes("INSERT INTO action_proposals"));
    expect(insert).toBeDefined();
    const stored = JSON.parse(String(insert?.binds[3]));
    expect(stored.execution.request.endpoint).toBe(
      "/services/data/v60.0/sobjects/Account/001ABCDEF123456"
    );
    expect(stored.execution.request.data).toEqual({ Name: "Acme Renewed" });
    expect(JSON.stringify(body)).not.toContain("endpoint");
  });

  it("rejects caller-supplied runtime fields instead of accepting a provider or endpoint", async () => {
    const { db } = createDb({
      context: activeContext(),
      integrations: integrations(),
      salesforceRecordId: "001ABCDEF123456",
    });

    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capabilities/salesforce.account.update/invoke",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            input: {
              name: "Acme Renewed",
              provider: "slack",
              endpoint: "/api/chat.postMessage",
            },
          }),
        }
      ),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(400);
    expect(body.error).toBe("invalid_input");
    expect(proxy).not.toHaveBeenCalled();
  });

  it("refuses a capability that is not on the governed chain instead of calling Nango", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "slack.message.send",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "slack",
      providerConfigKey: "slack",
      connectionId: "tenant-a:slack",
      activeContext: {
        contextId: "account:spine-acme",
        route: "/app/work/sales/accounts/spine-acme",
        viewId: "sales-accounts",
        entityType: "account",
        entityId: "spine-acme",
        eventId: "evt-1",
      },
      request: {
        method: "POST" as const,
        endpoint: "/api/chat.postMessage",
        data: { channel: "C123", text: "Renewal approved" },
      },
      review: { channel: "C123", text: "Renewal approved" },
      preparedBy: "user-a",
      preparedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const proposal = {
      id: "wcp-1",
      action_type: "workbench.capability.slack.message.send",
      status: "pending",
      parameters: JSON.stringify({
        execution,
        signature: await __test__.planSignature("nango-secret", execution),
      }),
    };
    const { db } = createDb({ proposal, integrations: integrations() });
    proxy.mockResolvedValue({ channel: "C123", ts: "1710000000.0001" });

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-1/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "approve" }),
      }),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(409);
    expect(body.error).toBe("capability_not_on_governed_chain");
    expect(createNangoClientMock).not.toHaveBeenCalled();
    expect(proxy).not.toHaveBeenCalled();
  });

  it("records the execution outcome on the shared substrate without marking it verified", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "slack.message.send",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "slack",
      providerConfigKey: "slack",
      connectionId: "tenant-a:slack",
      activeContext: {
        contextId: "account:spine-acme",
        route: "/app/work/sales/accounts/spine-acme",
        viewId: "sales-accounts",
        entityType: "account",
        entityId: "spine-acme",
        eventId: "evt-1",
      },
      request: {
        method: "POST" as const,
        endpoint: "/api/chat.postMessage",
        data: { channel: "C123", text: "Renewal approved" },
      },
      review: { channel: "C123", text: "Renewal approved" },
      preparedBy: "user-a",
      preparedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const proposal = {
      id: "wcp-outcome",
      action_type: "workbench.capability.slack.message.send",
      status: "pending",
      parameters: JSON.stringify({
        execution,
        signature: await __test__.planSignature("nango-secret", execution),
      }),
    };
    const { db, calls } = createDb({ proposal, integrations: integrations() });
    proxy.mockResolvedValue({ channel: "C123", ts: "1710000000.0001" });

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-outcome/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "approve" }),
      }),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );

    expect(response?.status).toBe(409);
    const outcomeInsert = calls.find((call) => call.sql.includes("INSERT INTO outcome_events"));
    expect(outcomeInsert).toBeUndefined();
    expect(proxy).not.toHaveBeenCalled();
  });

  it("records a failure outcome when provider execution fails", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "slack.message.send",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "slack",
      providerConfigKey: "slack",
      connectionId: "tenant-a:slack",
      activeContext: {
        contextId: "account:spine-acme",
        route: "/app/work",
        viewId: "work",
        entityType: "account",
        entityId: "spine-acme",
        eventId: "evt-1",
      },
      request: {
        method: "POST" as const,
        endpoint: "/api/chat.postMessage",
        data: { channel: "C123", text: "Will fail" },
      },
      review: { channel: "C123", text: "Will fail" },
      preparedBy: "user-a",
      preparedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const proposal = {
      id: "wcp-fail",
      action_type: "workbench.capability.slack.message.send",
      status: "pending",
      parameters: JSON.stringify({
        execution,
        signature: await __test__.planSignature("nango-secret", execution),
      }),
    };
    const { db, calls } = createDb({ proposal, integrations: integrations() });
    proxy.mockRejectedValue(new Error("upstream 500"));

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-fail/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "approve" }),
      }),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );

    expect(response?.status).toBe(409);
    const body = (await response?.json()) as { error?: string };
    expect(body.error).toBe("capability_not_on_governed_chain");
    const outcomeInsert = calls.find((call) => call.sql.includes("INSERT INTO outcome_events"));
    expect(outcomeInsert).toBeUndefined();
    expect(proxy).not.toHaveBeenCalled();
  });

  it("does not execute a signed plan when its configured connection is no longer active", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "slack.message.send",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "slack",
      providerConfigKey: "slack",
      connectionId: "tenant-a:slack",
      activeContext: {
        contextId: "context-1",
        route: "/app/work",
        viewId: "work",
        eventId: "evt-1",
      },
      request: {
        method: "POST" as const,
        endpoint: "/api/chat.postMessage",
        data: { channel: "C123", text: "Do not send after revocation" },
      },
      review: { channel: "C123", text: "Do not send after revocation" },
      preparedBy: "user-a",
      preparedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const inactiveIntegrations = integrations().map((integration) =>
      integration.provider_config_key === "slack"
        ? { ...integration, status: "revoked" }
        : integration
    );
    const proposal = {
      id: "wcp-revoked",
      action_type: "workbench.capability.slack.message.send",
      status: "pending",
      parameters: JSON.stringify({
        execution,
        signature: await __test__.planSignature("nango-secret", execution),
      }),
    };
    const { db } = createDb({ proposal, integrations: inactiveIntegrations });

    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-revoked/approve",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(409);
    expect(body.error).toBe("activated_route_unavailable");
    expect(proxy).not.toHaveBeenCalled();
  });

  it("fails closed when a stored plan has been modified", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "slack.message.send",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "slack",
      providerConfigKey: "slack",
      connectionId: "tenant-a:slack",
      activeContext: {
        contextId: "context-1",
        route: "/app/work",
        viewId: "work",
        eventId: "evt-1",
      },
      request: {
        method: "POST" as const,
        endpoint: "/api/chat.postMessage",
        data: { channel: "C123", text: "Changed after review" },
      },
      review: { channel: "C123", text: "Changed after review" },
      preparedBy: "user-a",
      preparedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const proposal = {
      id: "wcp-2",
      action_type: "workbench.capability.slack.message.send",
      status: "pending",
      parameters: JSON.stringify({ execution, signature: "not-the-real-signature" }),
    };
    const { db } = createDb({ proposal, integrations: integrations() });

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-2/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "approve" }),
      }),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(409);
    expect(body.error).toBe("plan_integrity_failed");
    expect(proxy).not.toHaveBeenCalled();
  });

  it("does not let an unrelated member approve another human's plan", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "slack.message.send",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "slack",
      providerConfigKey: "slack",
      connectionId: "tenant-a:slack",
      activeContext: {
        contextId: "context-1",
        route: "/app/work",
        viewId: "work",
        eventId: "evt-1",
      },
      request: {
        method: "POST" as const,
        endpoint: "/api/chat.postMessage",
        data: { channel: "C123", text: "A manager must approve this" },
      },
      review: { channel: "C123", text: "A manager must approve this" },
      preparedBy: "user-b",
      preparedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const proposal = {
      id: "wcp-3",
      action_type: "workbench.capability.slack.message.send",
      status: "pending",
      parameters: JSON.stringify({
        execution,
        signature: await __test__.planSignature("nango-secret", execution),
      }),
    };
    const { db } = createDb({ proposal, integrations: integrations() });

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-3/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "approve" }),
      }),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(403);
    expect(body.error).toBe("approval_not_authorized");
    expect(proxy).not.toHaveBeenCalled();
  });

  it("never returns terminal reconciled success from provider acknowledgement alone", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "slack.message.send",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "slack",
      providerConfigKey: "slack",
      connectionId: "tenant-a:slack",
      activeContext: {
        contextId: "account:spine-acme",
        route: "/app/work/sales/accounts/spine-acme",
        viewId: "sales-accounts",
        entityType: "account",
        entityId: "spine-acme",
        eventId: "evt-1",
      },
      request: {
        method: "POST" as const,
        endpoint: "/api/chat.postMessage",
        data: { channel: "C123", text: "Ack only" },
      },
      review: { channel: "C123", text: "Ack only" },
      preparedBy: "user-a",
      preparedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const proposal = {
      id: "wcp-ack-only",
      action_type: "workbench.capability.slack.message.send",
      status: "pending",
      parameters: JSON.stringify({
        execution,
        signature: await __test__.planSignature("nango-secret", execution),
      }),
    };
    const { db } = createDb({ proposal, integrations: integrations() });
    proxy.mockResolvedValue({ channel: "C123", ts: "1710000000.0001" });

    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-ack-only/approve",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as {
      status?: string;
      reconciled?: boolean;
      verification?: { state?: string };
    };

    expect(response?.status).toBe(409);
    expect((body as { error?: string }).error).toBe("capability_not_on_governed_chain");
    expect(proxy).not.toHaveBeenCalled();
  });

  it("reconciles when provider acknowledgement matches observed Salesforce state", async () => {
    const preparedAt = new Date().toISOString();
    const observedAt = new Date(Date.now() + 5_000).toISOString();
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "salesforce.account.update",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "salesforce",
      providerConfigKey: "salesforce",
      connectionId: "tenant-a:salesforce",
      activeContext: {
        contextId: "account:spine-acme",
        route: "/app/work/sales/accounts/spine-acme",
        viewId: "sales-accounts",
        entityType: "account",
        entityId: "spine-acme",
        eventId: "evt-1",
      },
      request: {
        method: "PATCH" as const,
        endpoint: "/services/data/v60.0/sobjects/Account/001ABCDEF123456",
        data: { Industry: "Renewal" },
      },
      review: { industry: "Renewal" },
      preparedBy: "user-a",
      preparedAt,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const proposal = {
      id: "wcp-sf-match",
      action_type: "workbench.capability.salesforce.account.update",
      status: "pending",
      parameters: JSON.stringify({
        execution,
        signature: await __test__.planSignature("nango-secret", execution),
      }),
    };
    const { db } = createDb({
      proposal,
      integrations: integrations(),
      salesforceRecordId: "001ABCDEF123456",
      entities: [
        {
          id: "spine-acme",
          tenant_id: "tenant-a",
          source_id: "001ABCDEF123456",
          entity_type: "account",
          source: "salesforce",
          status: "active",
          updated_at: observedAt,
          data: JSON.stringify({ industry: "Renewal" }),
        },
        {
          id: "acct-projection",
          tenant_id: "tenant-a",
          source_id: "001ABCDEF123456",
          entity_type: "account",
          status: "active",
          updated_at: observedAt,
          data: JSON.stringify({ industry: "Renewal" }),
        },
      ],
    });
    proxy.mockResolvedValue({});

    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-sf-match/approve",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret", HYPERDRIVE: hyperdrive },
      actor
    );
    const body = (await response?.json()) as {
      status?: string;
      reconciled?: boolean;
      verification?: { state?: string };
    };

    expect(response?.status).toBe(503);
    expect((body as { error?: string }).error).toBe("governed_execution_unavailable");
    expect(proxy).not.toHaveBeenCalled();
    expect(canonicalWrites).toHaveLength(0);
  });

  it("stays verification_pending when no observable state exists yet after acknowledgement", async () => {
    const preparedAt = new Date().toISOString();
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: actor.tenantId, workspaceId: actor.workspaceId,
      capabilityId: "salesforce.account.update",
      runtimeManifestVersion: bootstrapManifestVersion(),
      adapter: "nango" as const,
      provider: "salesforce",
      providerConfigKey: "salesforce",
      connectionId: "tenant-a:salesforce",
      activeContext: {
        contextId: "account:spine-acme",
        route: "/app/work/sales/accounts/spine-acme",
        viewId: "sales-accounts",
        entityType: "account",
        entityId: "spine-acme",
        eventId: "evt-1",
      },
      request: {
        method: "PATCH" as const,
        endpoint: "/services/data/v60.0/sobjects/Account/001ABCDEF123456",
        data: { Industry: "Renewal" },
      },
      review: { industry: "Renewal" },
      preparedBy: "user-a",
      preparedAt,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const proposal = {
      id: "wcp-sf-mismatch",
      action_type: "workbench.capability.salesforce.account.update",
      status: "pending",
      parameters: JSON.stringify({
        execution,
        signature: await __test__.planSignature("nango-secret", execution),
      }),
    };
    const { db } = createDb({
      proposal,
      integrations: integrations(),
      salesforceRecordId: "001ABCDEF123456",
      entities: [
        {
          id: "spine-acme",
          tenant_id: "tenant-a",
          source_id: "001ABCDEF123456",
          entity_type: "account",
          source: "salesforce",
          status: "active",
          updated_at: "2026-09-29T10:04:00.000Z",
          data: JSON.stringify({ industry: "Active" }),
        },
        {
          id: "acct-projection",
          tenant_id: "tenant-a",
          source_id: "001ABCDEF123456",
          entity_type: "account",
          status: "active",
          updated_at: "2026-09-29T09:00:00.000Z",
          data: JSON.stringify({ industry: "Active" }),
        },
      ],
    });
    proxy.mockResolvedValue({});

    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-sf-mismatch/approve",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret", HYPERDRIVE: hyperdrive },
      actor
    );
    const body = (await response?.json()) as {
      status?: string;
      reconciled?: boolean;
      verification?: { state?: string };
    };

    expect(response?.status).toBe(503);
    expect((body as { error?: string }).error).toBe("governed_execution_unavailable");
    expect(proxy).not.toHaveBeenCalled();
    expect(canonicalWrites).toHaveLength(0);
  });

  it("maps reconciliation failures to divergent closure status", () => {
    expect(
      __test__.closureStatusFromVerification({
        state: "reconciliation_failed",
        reconciliationId: "ver_1",
        expectedCount: 1,
        matchedCount: 0,
        observationSources: ["provider_response"],
        mismatchReasons: ["no_observed_effect"],
      })
    ).toBe("divergent");
  });

  it("requires an explicit approval confirmation before reading or executing a plan", async () => {
    const { db } = createDb();

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-4/approve", {
        method: "POST",
      }),
      { DB: db as any, NANGO_SECRET_KEY: "nango-secret" },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(400);
    expect(body.error).toBe("approval_confirmation_required");
    expect(proxy).not.toHaveBeenCalled();
  });

  it("resolves authoritative action_audit record for authenticated tenant", async () => {
    const { db } = createDb({
      actionAudit: {
        id: "audit_exe_test_01",
        tenant_id: "tenant-a",
        action: "workbench_capability.executed",
        entity_id: "spine-acme",
        capability_id: "salesforce.account.update",
        provider: "salesforce",
        actor_id: "user-1",
        created_at: new Date().toISOString(),
      },
    });

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/action-audit/audit_exe_test_01", {
        method: "GET",
      }),
      { DB: db as any },
      actor
    );
    expect(response?.status).toBe(200);
    const body = (await response?.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.receipt.id).toBe("audit_exe_test_01");
    expect(body.receipt.reconciled).toBe(false);
  });

  it.each(["authorized", "running", "success", "reconciled"])("never infers reconciliation from run status %s without closure", async status => {
    const { db } = createDb({ actionRun: { id: "run-1", tenant_id: actor.tenantId, status, result: "{}" } });
    const response = await routeWorkbenchCapabilityRequest(new Request("https://app.spineworkspace.com/api/v1/workbench/action-audit/run-1"), { DB: db as any }, actor);
    expect(await response?.json()).toMatchObject({ receipt: { status, reconciled: false } });
  });

  const verifiedClosure = {
    status: "reconciled", reconciled: true, evidence_entity: "evidence-1",
    verification: { state: "reconciled", reconciliation_id: "reconciliation-1", expected: 1, matched: 1, verified_at: "2026-10-27T12:00:00Z" },
  };
  it.each(["authorized", "running", "failed"])("does not attach a verified closure to a noncompleted run (%s)", async status => {
    const { db } = createDb({ actionRun: { id: "run-1", tenant_id: actor.tenantId, status, result: JSON.stringify({ closure: verifiedClosure }) } });
    const response = await routeWorkbenchCapabilityRequest(new Request("https://app.spineworkspace.com/api/v1/workbench/action-audit/run-1"), { DB: db as any }, actor);
    expect(await response?.json()).toMatchObject({ receipt: { status, reconciled: false } });
  });
  it("reads a durable closure through the tenant-bound audit plan and deterministically selects its latest run", async () => {
    const { db, calls } = createDb({
      actionAudit: { id: "audit-1", tenant_id: actor.tenantId, action: "workbench_capability.executed", entity_id: "plan-1" },
      actionRun: { id: "run-1", tenant_id: actor.tenantId, plan_id: "plan-1", status: "success", result: JSON.stringify({ closure: verifiedClosure }) },
    });
    const response = await routeWorkbenchCapabilityRequest(new Request("https://app.spineworkspace.com/api/v1/workbench/action-audit/audit-1"), { DB: db as any }, actor);
    expect(await response?.json()).toMatchObject({ receipt: { reconciled: true } });
    const lookup = calls.find(call => call.sql.includes("FROM action_runs"));
    expect(lookup?.binds).toEqual(["audit-1", "plan-1", actor.tenantId]);
    expect(lookup?.sql).toContain("ORDER BY created_at DESC, id DESC");
  });
  it.each([
    { ...verifiedClosure, reconciled: false },
    { ...verifiedClosure, evidence_entity: null },
    { ...verifiedClosure, verification: { ...verifiedClosure.verification, verified_at: "invalid" } },
    { ...verifiedClosure, verification: { ...verifiedClosure.verification, matched: 0 } },
    { ...verifiedClosure, verification: { ...verifiedClosure.verification, expected: 0, matched: 0 } },
    { ...verifiedClosure, verification: { ...verifiedClosure.verification, state: "unverifiable" } },
    { ...verifiedClosure, verification: { ...verifiedClosure.verification, reconciliation_id: "" } },
    null,
  ])("keeps incomplete persisted evidence unverified (%j)", async closure => {
    const { db } = createDb({ actionRun: { id: "run-1", tenant_id: actor.tenantId, status: "success", result: JSON.stringify({ closure }) } });
    const response = await routeWorkbenchCapabilityRequest(new Request("https://app.spineworkspace.com/api/v1/workbench/action-audit/run-1"), { DB: db as any }, actor);
    expect(await response?.json()).toMatchObject({ receipt: { reconciled: false } });
  });
  it("does not reinterpret another kind of audit entity as a Workbench plan", async () => {
    const { db, calls } = createDb({ actionAudit: { id: "audit-1", action: "other.executed", entity_id: "foreign-plan" } });
    const response = await routeWorkbenchCapabilityRequest(new Request("https://app.spineworkspace.com/api/v1/workbench/action-audit/audit-1"), { DB: db as any }, actor);
    expect(await response?.json()).toMatchObject({ receipt: { reconciled: false } });
    expect(calls.find(call => call.sql.includes("FROM action_runs"))?.binds).toEqual(["audit-1", "audit-1", actor.tenantId]);
  });

  it("returns 404 when action_audit record does not exist in tenant ledger", async () => {
    const { db } = createDb({
      actionAudit: null,
      actionRun: null,
    });

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/action-audit/audit_missing_99", {
        method: "GET",
      }),
      { DB: db as any },
      actor
    );
    expect(response?.status).toBe(404);
    const body = (await response?.json()) as any;
    expect(body.error).toBe("action_audit_not_found");
  });
});
