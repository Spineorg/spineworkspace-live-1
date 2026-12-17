import { describe, expect, it } from "vitest";
import {
  applySchemaVersion,
  createBaseSpineProposal,
  ensureInitialBaseSchemaVersion,
  getCurrentSchemaVersion,
  internalTokenMatches,
  propagateAndPersistSchemaVersion,
  validateProposedSchema,
} from "./schema-versions";

type Row = Record<string, unknown>;

/** Minimal D1 stand-in that enforces the migration's UNIQUE constraints. */
function fakeD1() {
  const rows: Row[] = [];
  const db = {
    rows,
    prepare(sql: string) {
      let params: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          params = values;
          return stmt;
        },
        async first<T>(): Promise<T | null> {
          const [tenant, workspace, third] = params;
          const scoped = rows.filter((r) => r.tenant_id === tenant && r.workspace_id === workspace);
          if (sql.includes("content_hash = ?")) {
            return (scoped.find((r) => r.content_hash === third) as T) ?? null;
          }
          if (sql.includes("ORDER BY version DESC")) {
            const sorted = [...scoped].sort((a, b) => (b.version as number) - (a.version as number));
            return (sorted[0] as T) ?? null;
          }
          throw new Error(`unexpected query: ${sql}`);
        },
        async run() {
          const [id, tenant_id, workspace_id, version, content_hash, status, schema_json, validation_json, applied_by, created_at] = params;
          // The migration's id PRIMARY KEY is table-wide; the other keys are per workspace.
          if (rows.some((r) => r.id === id)) throw new Error("UNIQUE constraint failed: schema_versions.id");
          const clash = rows.some(
            (r) =>
              r.tenant_id === tenant_id &&
              r.workspace_id === workspace_id &&
              (r.content_hash === content_hash || r.version === version)
          );
          if (clash) throw new Error("UNIQUE constraint failed");
          rows.push({ id, tenant_id, workspace_id, version, content_hash, status, schema_json, validation_json, applied_by, created_at });
          return { success: true };
        },
      };
      return stmt;
    },
  };
  return db;
}

const schema = {
  entityTypes: ["work_item", "account", "contact"],
  domains: ["personal", "account-success"],
  capabilities: [],
};
const scope = { tenantId: "t1", workspaceId: "w1", actorId: "u1" };

describe("validateProposedSchema", () => {
  it("accepts a well-formed schema and sorts it canonically", () => {
    const result = validateProposedSchema(schema);
    expect(result.validation.valid).toBe(true);
    expect(result.schema?.entityTypes).toEqual(["account", "contact", "work_item"]);
  });

  it("rejects empty, malformed and duplicate keys", () => {
    const result = validateProposedSchema({
      entityTypes: ["Account", "account", "account"],
      domains: [],
    });
    expect(result.validation.valid).toBe(false);
    expect(result.validation.issues).toEqual(
      expect.arrayContaining([
        'entityTypes contains invalid key "Account"',
        'entityTypes contains duplicate "account"',
        "domains must not be empty",
      ])
    );
  });
});

describe("applySchemaVersion", () => {
  it("persists version 1 as validated and reads it back as current", async () => {
    const db = fakeD1() as unknown as D1Database;
    const result = await applySchemaVersion(db, { ...scope, schema });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.idempotent).toBe(false);
    expect(result.record.version).toBe(1);
    expect(result.record.status).toBe("validated");
    const current = await getCurrentSchemaVersion(db, "t1", "w1");
    expect(current?.schemaId).toBe(result.record.schemaId);
  });

  it("is idempotent for the same content regardless of key order", async () => {
    const db = fakeD1();
    const first = await applySchemaVersion(db as unknown as D1Database, { ...scope, schema });
    const retry = await applySchemaVersion(db as unknown as D1Database, {
      ...scope,
      schema: { ...schema, entityTypes: [...schema.entityTypes].reverse() },
    });
    expect(retry.ok && retry.idempotent).toBe(true);
    expect(first.ok && retry.ok && retry.record.schemaId === first.record.schemaId).toBe(true);
    expect(db.rows).toHaveLength(1);
  });

  it("increments the version when the content changes", async () => {
    const db = fakeD1() as unknown as D1Database;
    await applySchemaVersion(db, { ...scope, schema });
    const next = await applySchemaVersion(db, {
      ...scope,
      schema: { ...schema, entityTypes: [...schema.entityTypes, "document"] },
    });
    expect(next.ok && next.record.version).toBe(2);
  });

  it("gives each tenant and workspace its own version 1 of identical content", async () => {
    const db = fakeD1();
    const first = await applySchemaVersion(db as unknown as D1Database, { ...scope, schema });
    const otherTenant = await applySchemaVersion(db as unknown as D1Database, {
      ...scope,
      tenantId: "t2",
      workspaceId: "w9",
      schema,
    });
    const otherWorkspace = await applySchemaVersion(db as unknown as D1Database, {
      ...scope,
      workspaceId: "w2",
      schema,
    });
    for (const result of [first, otherTenant, otherWorkspace]) {
      expect(result.ok && !result.idempotent && result.record.version).toBe(1);
    }
    const ids = [first, otherTenant, otherWorkspace].map((r) => (r.ok ? r.record.schemaId : ""));
    expect(new Set(ids).size).toBe(3);
    const read = await getCurrentSchemaVersion(db as unknown as D1Database, "t2", "w9");
    expect(read?.schemaId).toBe(ids[1]);
  });

  it("isolates workspaces and persists nothing for an invalid schema", async () => {
    const db = fakeD1();
    await applySchemaVersion(db as unknown as D1Database, { ...scope, schema });
    expect(await getCurrentSchemaVersion(db as unknown as D1Database, "t1", "w2")).toBeNull();
    const invalid = await applySchemaVersion(db as unknown as D1Database, {
      ...scope,
      schema: { entityTypes: [], domains: [] },
    });
    expect(invalid.ok).toBe(false);
    expect(db.rows).toHaveLength(1);
  });
});

describe("internalTokenMatches", () => {
  it("fails closed when the token is unset or wrong", () => {
    expect(internalTokenMatches(undefined, "x")).toBe(false);
    expect(internalTokenMatches("secret", null)).toBe(false);
    expect(internalTokenMatches("secret", "secreT")).toBe(false);
    expect(internalTokenMatches("secret", "secret")).toBe(true);
  });
});

describe("Two-Phase Adaptive Spine Schema Lifecycle in schema-ai", () => {
  it("provisions the exact same Base Spine Schema v1 for every new user or org", async () => {
    const db = fakeD1() as unknown as D1Database;

    const tenantA = await ensureInitialBaseSchemaVersion(db, {
      tenantId: "user-tenant-1",
      workspaceId: "ws-user-1",
      actorId: "actor-1",
    });
    const tenantB = await ensureInitialBaseSchemaVersion(db, {
      tenantId: "org-tenant-2",
      workspaceId: "ws-org-2",
      actorId: "actor-2",
    });

    expect(tenantA.ok && tenantB.ok).toBe(true);
    if (!tenantA.ok || !tenantB.ok) return;

    expect(tenantA.record.version).toBe(1);
    expect(tenantB.record.version).toBe(1);
    expect(tenantA.record.schema).toEqual(createBaseSpineProposal("user-tenant-1"));
    expect(tenantA.record.schema).toEqual(tenantB.record.schema);
    expect(tenantA.record.contentHash).toBe(tenantB.record.contentHash);
    expect(tenantA.record.schemaId).not.toBe(tenantB.record.schemaId);
  });

  it("adapts a tenant schema dynamically as connector data propagates", async () => {
    const db = fakeD1() as unknown as D1Database;

    const first = await propagateAndPersistSchemaVersion(db, {
      tenantId: "org-tenant-3",
      workspaceId: "ws-org-3",
      actorId: "actor-3",
      propagation: {
        connectorId: "hubspot",
        entityTypes: ["deal", "opportunity"],
        domains: ["sales", "customer-success"],
        capabilities: ["crm-sync"],
      },
    });

    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.record.version).toBe(1);
    expect(first.record.schema.entityTypes).toEqual(
      expect.arrayContaining(["account", "contact", "deal", "opportunity"])
    );
    expect(first.record.schema.domains).toEqual(
      expect.arrayContaining(["personal", "sales", "customer-success"])
    );
    expect(first.adaptiveState?.adaptationStage).toBe("adapted");
    expect(first.adaptiveState?.propagatedConnectors).toEqual(["hubspot"]);

    const second = await propagateAndPersistSchemaVersion(db, {
      tenantId: "org-tenant-3",
      workspaceId: "ws-org-3",
      actorId: "actor-3",
      propagation: {
        connectorId: "zendesk",
        entityTypes: ["ticket"],
        domains: ["customer-support"],
        capabilities: ["ticket-triage"],
      },
    });

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.record.version).toBe(2);
    expect(second.record.schema.entityTypes).toContain("ticket");
    expect(second.record.schema.domains).toContain("customer-support");
    expect(second.record.schema.capabilities).toEqual(["crm-sync", "ticket-triage"]);
    expect(second.adaptiveState?.propagatedConnectors).toEqual(["hubspot", "zendesk"]);
  });

  it("lets a joining organization member inherit the evolved schema without resetting to Base v1", async () => {
    const db = fakeD1() as unknown as D1Database;

    const initial = await ensureInitialBaseSchemaVersion(db, {
      tenantId: "tenant_acme",
      workspaceId: "ws_main",
      actorId: "actor_founder",
    });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;
    expect(initial.record.version).toBe(1);

    const evolved = await propagateAndPersistSchemaVersion(db, {
      tenantId: "tenant_acme",
      workspaceId: "ws_main",
      actorId: "actor_founder",
      propagation: {
        connectorId: "hubspot",
        entityTypes: ["deal", "subscription"],
        domains: ["customer-success", "sales"],
        capabilities: ["crm-deal-read"],
      },
    });
    expect(evolved.ok).toBe(true);
    if (!evolved.ok) return;
    expect(evolved.record.version).toBe(2);

    const joined = await ensureInitialBaseSchemaVersion(db, {
      tenantId: "tenant_acme",
      workspaceId: "ws_main",
      actorId: "actor_joining_member",
    });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(joined.idempotent).toBe(true);
    expect(joined.record.version).toBe(2);
    expect(joined.record.schema.entityTypes).toEqual(
      expect.arrayContaining(["account", "deal", "subscription"])
    );
    expect(joined.record.schema.domains).toEqual(
      expect.arrayContaining(["personal", "customer-success", "sales"])
    );
    expect(joined.record.schema.capabilities).toEqual(["crm-deal-read"]);
    expect(joined.record.adaptiveState?.extensions.hubspot.connector_source).toBe("hubspot");
  });

  it("versions mapping-only changes, preserves provenance, and rejects a different namespace owner", async () => {
    const db = fakeD1() as unknown as D1Database;
    await ensureInitialBaseSchemaVersion(db, scope);
    const crm = {
      connectorId: "hubspot",
      namespace: "crm",
      attributes: { accountLabel: "company_name", stage: "pipeline_stage" },
      rawPayloadId: "schema-discovery-1",
    };
    const first = await propagateAndPersistSchemaVersion(db, { ...scope, propagation: crm });
    const retry = await propagateAndPersistSchemaVersion(db, {
      ...scope,
      propagation: { ...crm, rawPayloadId: "schema-discovery-retry" },
    });
    expect(retry.ok && retry.idempotent).toBe(true);
    expect(retry.ok && retry.record.schemaId).toBe(first.ok && first.record.schemaId);
    expect(retry.adaptiveState?.extensions.crm.provenance?.raw_payload_id).toBe("schema-discovery-1");

    const changed = await propagateAndPersistSchemaVersion(db, {
      ...scope,
      propagation: { ...crm, attributes: { accountLabel: "display_name" }, rawPayloadId: "schema-discovery-2" },
    });
    expect(changed.ok && changed.record.version).toBe(3);
    expect(changed.adaptiveState?.extensions.crm.attributes).toEqual({
      accountLabel: "display_name",
      stage: "pipeline_stage",
    });
    const denied = await propagateAndPersistSchemaVersion(db, {
      ...scope,
      propagation: { ...crm, connectorId: "another-crm" },
    });
    expect(denied).toEqual({
      ok: false,
      validation: { valid: false, issues: [expect.stringContaining('Adaptive namespace "crm" belongs to another connector')] },
    });
    const current = await getCurrentSchemaVersion(db, scope.tenantId, scope.workspaceId);
    expect(current?.version).toBe(3);
    expect(current?.adaptiveState?.extensions.crm.provenance?.raw_payload_id).toBe("schema-discovery-2");
  });

  it("retains both namespaces when CRM and billing propagate concurrently", async () => {
    const db = fakeD1() as unknown as D1Database;
    await ensureInitialBaseSchemaVersion(db, scope);
    const results = await Promise.all([
      propagateAndPersistSchemaVersion(db, { ...scope, propagation: { connectorId: "crm", entityTypes: ["deal"] } }),
      propagateAndPersistSchemaVersion(db, { ...scope, propagation: { connectorId: "billing", entityTypes: ["subscription"] } }),
    ]);
    expect(results.map((result) => result.ok && result.record.version).sort()).toEqual([2, 3]);
    const current = await getCurrentSchemaVersion(db, scope.tenantId, scope.workspaceId);
    expect(current?.schema.entityTypes).toEqual(expect.arrayContaining(["account", "deal", "subscription"]));
    expect(current?.adaptiveState?.activeNamespaces).toEqual(["billing", "crm"]);
  });
});
