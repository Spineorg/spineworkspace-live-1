import { describe, expect, it } from "vitest";

import {
  completeManagedConnectionChain,
  normalizeAccountKey,
  projectHostConnector,
  projectHostObject,
  type D1DatabaseLike,
  type HostReportConnector,
} from "./host-connector-projection";

interface Row {
  tenant_id: string;
  provider_config_key: string;
  nango_connection_id: string;
  status: string;
  metadata: string;
}

interface FabricRow {
  id: string;
  tenant_id: string;
  object_type: string;
  object_key: string;
  bindings: string;
  metadata: string;
}

/** Minimal in-memory D1 for tenant_integrations + tenant_fabric_objects. */
function createDb() {
  const rows = new Map<string, Row>();
  const objects = new Map<string, FabricRow>();
  const tenantConnections: { id: string; provider: string }[] = [];
  const spineEntities = new Map<string, { id: string; tenant_id: string; type: string; data: string }>();
  const spineLinks = new Map<string, { id: string; tenant_id: string; source_id: string; target_id: string; link_type: string }>();
  const db: D1DatabaseLike = {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          return {
            async run() {
              if (sql.startsWith("INSERT INTO tenant_integrations")) {
                const [, tenant, key, ref, status, , meta] = binds as string[];
                rows.set(`${tenant}|${key}`, {
                  tenant_id: tenant,
                  provider_config_key: key,
                  nango_connection_id: ref,
                  status,
                  metadata: meta,
                });
              } else if (sql.startsWith("UPDATE tenant_integrations SET status")) {
                const [status, meta, _now, tenant, key] = binds as string[];
                const row = rows.get(`${tenant}|${key}`);
                if (row) {
                  row.status = status;
                  row.metadata = meta;
                }
              } else if (sql.startsWith("UPDATE tenant_integrations SET metadata")) {
                const [meta, _now, tenant, key] = binds as string[];
                const row = rows.get(`${tenant}|${key}`);
                if (row) row.metadata = meta;
              } else if (sql.startsWith("INSERT INTO tenant_connections")) {
                const [id, _t, _w, _c, _ct, provider] = binds as string[];
                tenantConnections.push({ id, provider });
              } else if (sql.includes("INSERT INTO spine_entities")) {
                const [id, tenant, sourceId, name, data] = binds as string[];
                const typeMatch = sql.match(/'(ecosystem\.[a-z_]+)'/);
                spineEntities.set(id, { id, tenant_id: tenant, type: typeMatch?.[1] || "", data: data || name || sourceId });
              } else if (sql.includes("INTO spine_entity_links")) {
                const [id, tenant, source_id, target_id] = binds as string[];
                const linkMatch = sql.match(/'([a-z_]+_has_[a-z_]+)'/);
                spineLinks.set(id, { id, tenant_id: tenant, source_id, target_id, link_type: linkMatch?.[1] || "" });
              } else if (sql.startsWith("INSERT INTO tenant_fabric_objects")) {
                const [id, tenant, type, key, , _status, bindings, meta] = binds as string[];
                objects.set(`${tenant}|${key}`, {
                  id,
                  tenant_id: tenant,
                  object_type: type,
                  object_key: key,
                  bindings,
                  metadata: meta,
                });
              } else if (sql.startsWith("UPDATE tenant_fabric_objects")) {
                const [bindings, meta, , , tenant, key] = binds as string[];
                const row = objects.get(`${tenant}|${key}`);
                if (row) {
                  row.bindings = bindings;
                  row.metadata = meta;
                }
              }
              return { success: true };
            },
            async first<T>() {
              if (sql.includes("FROM tenant_fabric_objects")) {
                const [tenant, key] = binds as string[];
                const row = objects.get(`${tenant}|${key}`);
                return (row
                  ? { id: row.id, bindings: row.bindings, metadata: row.metadata }
                  : null) as T | null;
              }
              if (sql.includes("FROM tenant_integrations")) {
                const [tenant, key] = binds as string[];
                const row = rows.get(`${tenant}|${key}`);
                return (row
                  ? {
                      nango_connection_id: row.nango_connection_id,
                      status: row.status,
                      metadata: row.metadata,
                    }
                  : null) as T | null;
              }
              return null as T | null;
            },
            async all() {
              return { results: [] };
            },
          };
        },
        async run() {
          return { success: true };
        },
        async first<T>() {
          return null as T | null;
        },
        async all() {
          return { results: [] };
        },
      };
    },
  };
  return { db, rows, objects, tenantConnections, spineEntities, spineLinks };
}

const actor = { tenantId: "t1", userId: "u1" };

describe("host connector projection — account-aware dedup", () => {
  it("unifies the same account reported by two hosts into one binding", async () => {
    const { db, rows } = createDb();
    const entry = { provider: "apollo", status: "connected", account_label: "work@acme.com" };
    await projectHostConnector(db, actor, entry, { host: "devin", origin: "host_composed" });
    await projectHostConnector(db, actor, entry, { host: "claude", origin: "host_composed" });

    const row = rows.get("t1|apollo")!;
    const accounts = JSON.parse(row.metadata).accounts;
    // one account binding, both hosts recorded
    expect(Object.keys(accounts)).toEqual(["work@acme.com"]);
    expect(accounts["work@acme.com"].hosts.sort()).toEqual(["claude", "devin"]);
    // host-independent ref — the same account collapses to one connection id
    expect(accounts["work@acme.com"].connection_ref).toBe("managed:apollo:work@acme.com");
  });

  it("projects ecosystem.tenant, ecosystem.provider, and ecosystem.connection_route into spine_entities", async () => {
    const { db, spineEntities, spineLinks } = createDb();
    const res = await projectHostConnector(
      db,
      actor,
      { provider: "github", status: "connected", account_label: "nirmpapri@gmail.com" },
      { host: "cursor", origin: "host_composed" }
    );
    await completeManagedConnectionChain(
      { DB: db },
      actor,
      "github",
      res.connection_id!,
      "cursor",
      "connected",
      ["repo"],
      false
    );
    expect(spineEntities.get("ent_eco_tenant_t1")?.type).toBe("ecosystem.tenant");
    expect(spineEntities.get("ent_eco_prov_t1_github")?.type).toBe("ecosystem.provider");
    expect(spineEntities.get("ent_eco_route_t1_cursor_github")?.type).toBe(
      "ecosystem.connection_route"
    );
    expect(spineLinks.get("lnk_ent_eco_tenant_t1_ent_eco_prov_t1_github")?.link_type).toBe(
      "tenant_has_provider"
    );
    expect(
      spineLinks.get("lnk_ent_eco_prov_t1_github_ent_eco_route_t1_cursor_github")?.link_type
    ).toBe("provider_has_route");
  });

  it("keeps two different accounts of one provider as separate pieces", async () => {
    const { db, rows } = createDb();
    await projectHostConnector(
      db,
      actor,
      { provider: "apollo", status: "connected", account_label: "work@acme.com" },
      { host: "devin", origin: "host_composed" }
    );
    await projectHostConnector(
      db,
      actor,
      { provider: "apollo", status: "connected", account_label: "personal@gmail.com" },
      { host: "claude", origin: "host_composed" }
    );

    const row = rows.get("t1|apollo")!;
    const accounts = JSON.parse(row.metadata).accounts;
    expect(Object.keys(accounts).sort()).toEqual(["personal@gmail.com", "work@acme.com"]);
    expect(accounts["personal@gmail.com"].connection_ref).toBe(
      "managed:apollo:personal@gmail.com"
    );
    expect(accounts["work@acme.com"].connection_ref).toBe("managed:apollo:work@acme.com");
  });

  it("scopes unidentified bindings to the reporting host", async () => {
    const { db, rows } = createDb();
    const r1 = await projectHostConnector(
      db,
      actor,
      { provider: "notion", status: "connected" },
      { host: "devin", origin: "host_composed" }
    );
    const r2 = await projectHostConnector(
      db,
      actor,
      { provider: "notion", status: "connected" },
      { host: "claude", origin: "host_composed" }
    );
    // cannot prove same account → stays host-scoped, two bindings
    expect(r1.connection_id).toBe("managed:devin:notion");
    expect(r2.connection_id).toBe("managed:claude:notion");
    const accounts = JSON.parse(rows.get("t1|notion")!.metadata).accounts;
    expect(Object.keys(accounts).sort()).toEqual(["~host:claude", "~host:devin"]);
  });

  it("rejects credential-shaped payloads", async () => {
    const { db } = createDb();
    const res = await projectHostConnector(
      db,
      actor,
      // hosts can send arbitrary shapes — the credential-shaped key must be rejected
      { provider: "apollo", status: "connected", access_token: "leak" } as HostReportConnector,
      { host: "devin", origin: "host_composed" }
    );
    expect(res.outcome).toBe("rejected");
    expect(res.reason).toBe("credentials_not_accepted");
  });
});

describe("host fabric-object projection — continuity graph dedup", () => {
  it("merges the same object_key reported by two hosts into one object", async () => {
    const { db, objects } = createDb();
    const entry = { object_type: "skill", object_key: "skill:aws-cdk", name: "aws-cdk" };
    await projectHostObject(db, actor, entry, { host: "claude", origin: "host_composed" });
    const res = await projectHostObject(db, actor, entry, { host: "cursor", origin: "host_composed" });

    expect(res.outcome).toBe("merged");
    const row = objects.get("t1|skill:aws-cdk")!;
    const bindings = JSON.parse(row.bindings);
    expect(bindings.map((b: { host: string }) => b.host).sort()).toEqual(["claude", "cursor"]);
  });

  it("keeps distinct object_keys as separate pieces", async () => {
    const { db, objects } = createDb();
    await projectHostObject(
      db, actor,
      { object_type: "memory_store", object_key: "memory_store:claude:auto" },
      { host: "claude", origin: "host_composed" }
    );
    await projectHostObject(
      db, actor,
      { object_type: "memory_store", object_key: "memory_store:devin:brain" },
      { host: "devin", origin: "host_composed" }
    );
    // federated memory: two stores, indexed — never merged
    expect(objects.size).toBe(2);
  });

  it("rejects credential-shaped metadata", async () => {
    const { db } = createDb();
    const res = await projectHostObject(
      db, actor,
      { object_type: "skill", object_key: "skill:x", metadata: { api_key: "leak" } },
      { host: "devin", origin: "host_composed" }
    );
    expect(res.outcome).toBe("rejected");
    expect(res.reason).toBe("credentials_not_accepted");
  });

  it("rejects malformed keys and flags unrecognized types", async () => {
    const { db } = createDb();
    const bad = await projectHostObject(
      db, actor, { object_type: "skill", object_key: "NO COLON PREFIX" },
      { host: "devin", origin: "host_composed" }
    );
    expect(bad.outcome).toBe("rejected");
    const odd = await projectHostObject(
      db, actor, { object_type: "hoverboard", object_key: "hoverboard:marty" },
      { host: "devin", origin: "host_composed" }
    );
    expect(odd.outcome).toBe("inserted"); // persist broadly
    expect(odd.reason).toBe("unrecognized_type"); // flag for review
  });
});

describe("normalizeAccountKey", () => {
  it("normalizes labels and rejects empty", () => {
    expect(normalizeAccountKey("  Work@Acme.COM ")).toBe("work@acme.com");
    expect(normalizeAccountKey("Acme Corp (prod)")).toBe("acme-corp-prod");
    expect(normalizeAccountKey("")).toBeUndefined();
    expect(normalizeAccountKey(undefined)).toBeUndefined();
  });
});
