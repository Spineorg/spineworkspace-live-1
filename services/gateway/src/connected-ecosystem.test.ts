import { describe, expect, it, vi } from "vitest";
import { routeConnectedEcosystemRequest } from "./connected-ecosystem";

const actor = { tenantId: "tenant-a", userId: "user-a" };

interface DbOptions {
  runtimeConfig?: Record<string, string | null> | null;
  integrations?: Array<Record<string, string | null>>;
  context?: Record<string, string | null> | null;
  entity?: Record<string, string | null> | null;
  relationships?: Array<Record<string, string | number | null>>;
  contextUnavailable?: boolean;
  relationshipsUnavailable?: boolean;
}

function createDb(options: DbOptions = {}) {
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (..._binds: unknown[]) => ({
        all: vi.fn(async () => {
          if (sql.includes("FROM tenant_integrations"))
            return { results: options.integrations || [] };
          if (sql.includes("FROM spine_entity_links")) {
            if (options.relationshipsUnavailable)
              throw new Error("no such table: spine_entity_links");
            return { results: options.relationships || [] };
          }
          return { results: [] };
        }),
        first: vi.fn(async () => {
          if (sql.includes("FROM tenant_spine_config")) return options.runtimeConfig || null;
          if (sql.includes("FROM active_work_context")) {
            if (options.contextUnavailable) throw new Error("no such table: active_work_context");
            return options.context || null;
          }
          if (sql.includes("FROM spine_entities")) return options.entity || null;
          return null;
        }),
      }),
    })),
  };
  return db;
}

function activeContext() {
  return {
    context_id: "account:spine-acme",
    route: "/app/work/sales/accounts/spine-acme",
    view_id: "sales-accounts",
    entity_type: "account",
    entity_id: "spine-acme",
  };
}

describe("Connected Ecosystem evidence facade", () => {
  it("returns only configuration-activated routes and never leaks connection execution details", async () => {
    const db = createDb({
      runtimeConfig: {
        connected_connectors: JSON.stringify(["slack"]),
        schema_version: "v9",
        updated_at: "2026-07-14T00:00:00.000Z",
      },
      integrations: [
        {
          provider_config_key: "slack",
          nango_connection_id: "tenant-a:slack-private-connection",
          status: "active",
          metadata: JSON.stringify({ scopes: ["chat:write"], secret: "must-not-leak" }),
        },
        {
          provider_config_key: "salesforce",
          nango_connection_id: "tenant-a:salesforce-private-connection",
          status: "active",
          metadata: "{}",
        },
      ],
      context: activeContext(),
      entity: { id: "spine-acme", entity_type: "account" },
      relationships: [
        { relationship_type: "account_has_contact", relationship_count: 3 },
        { relationship_type: "account_has_opportunity", relationship_count: 2 },
      ],
    });

    const response = await routeConnectedEcosystemRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/connected-ecosystem"),
      { DB: db as any },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(200);
    expect(body).toMatchObject({
      version: "connected-ecosystem-evidence.v1",
      activation: { source: "tenant_spine_config", routeCount: 1 },
      routes: [
        {
          capabilityId: "slack.message.send",
          provider: "slack",
          health: { state: "active", source: "tenant_integration_registry" },
        },
      ],
      integrations: [
        {
          provider: "slack",
          activatedCapabilityIds: ["slack.message.send"],
          health: "active",
        },
      ],
      activeWorkContext: {
        state: "active",
        contextId: "account:spine-acme",
        entity: { id: "spine-acme", type: "account" },
      },
      verifiedRelationshipSummary: {
        verification: "verified",
        relationshipCount: 5,
      },
    });
    expect(body.routes).toHaveLength(1);
    expect(body.routes[0].path).toEqual([
      "Workbench",
      "Capability Fabric",
      "Governance approval",
      "Hermes",
      "Activated Nango adapter",
      "Provider: slack",
    ]);
    expect(JSON.stringify(body)).not.toContain("tenant-a:slack-private-connection");
    expect(JSON.stringify(body)).not.toContain("tenant-a:salesforce-private-connection");
    expect(JSON.stringify(body)).not.toContain("must-not-leak");
    expect(JSON.stringify(body)).not.toContain("chat:write");
    expect(JSON.stringify(body)).not.toContain("/api/chat.postMessage");
  });

  it("does not represent a configured but inactive integration as an ecosystem route", async () => {
    const db = createDb({
      runtimeConfig: {
        connected_connectors: JSON.stringify(["slack"]),
        schema_version: "v10",
        updated_at: "2026-07-14T00:00:00.000Z",
      },
      integrations: [
        {
          provider_config_key: "slack",
          nango_connection_id: "tenant-a:slack-private-connection",
          status: "revoked",
          metadata: "{}",
        },
      ],
    });

    const response = await routeConnectedEcosystemRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/connected-ecosystem"),
      { DB: db as any },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(200);
    expect(body.activation.routeCount).toBe(0);
    expect(body.routes).toEqual([]);
    expect(body.integrations).toEqual([]);
    expect(body.activeWorkContext).toEqual({ state: "none" });
  });

  it("keeps active-route evidence available when optional context or relationship projections are unavailable", async () => {
    const db = createDb({
      runtimeConfig: {
        connected_connectors: JSON.stringify(["jira"]),
        schema_version: "v11",
        updated_at: "2026-07-14T00:00:00.000Z",
      },
      integrations: [
        {
          provider_config_key: "jira",
          nango_connection_id: "tenant-a:jira-private-connection",
          status: "connected",
          metadata: "{}",
        },
      ],
      contextUnavailable: true,
      relationshipsUnavailable: true,
    });

    const response = await routeConnectedEcosystemRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/connected-ecosystem"),
      { DB: db as any },
      actor
    );
    const body = (await response?.json()) as any;

    expect(response?.status).toBe(200);
    expect(body.routes).toMatchObject([{ capabilityId: "jira.issue.create", provider: "jira" }]);
    expect(body.activeWorkContext).toEqual({ state: "unavailable" });
    expect(body.verifiedRelationshipSummary).toBeUndefined();
  });

  it("only accepts the authenticated read route", async () => {
    const db = createDb();
    const post = await routeConnectedEcosystemRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/connected-ecosystem", {
        method: "POST",
      }),
      { DB: db as any },
      actor
    );
    const other = await routeConnectedEcosystemRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/not-connected-ecosystem"),
      { DB: db as any },
      actor
    );

    expect(post?.status).toBe(405);
    expect(other).toBeNull();
  });
});
