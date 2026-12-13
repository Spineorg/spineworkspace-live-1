import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import { NeonCapabilityRegistryStore, type NeonSqlFunction } from "./capability-registry-store";
import { canonicalSemantic } from "./canonical-registry-authority";
import { TOOL_CAPABILITIES, type CapabilityRouteDescriptor } from "@spineworkspace/capability";
const databaseUrl = process.env.SPINE_LOCAL_REGISTRY_TEST_DATABASE_URL;
if (process.env.SPINE_LOCAL_REGISTRY_TEST_REQUIRED === "true" && !databaseUrl)
  throw new Error("Owned registry PostgreSQL required");
const suite = databaseUrl ? describe : describe.skip;
const migration = (name: string) =>
  readFileSync(new NodeURL(`../../../sql-migrations/${name}`, import.meta.url), "utf8");
suite("actual PostgreSQL registry authority", () => {
  let admin: Client;
  const sql: NeonSqlFunction = async (strings, ...values) => {
    const client = new Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 2000,
      statement_timeout: 5000,
    });
    try {
      await client.connect();
      return (
        await client.query(
          strings
            .map((part, index) => part + (index < values.length ? `$${index + 1}` : ""))
            .join(""),
          values
        )
      ).rows;
    } finally {
      await client.end();
    }
  };
  const store = () => new NeonCapabilityRegistryStore(sql);
  const route: CapabilityRouteDescriptor = {
    routeId: "route-fixture",
    capabilityId: "repo.read",
    connectionBindingId: "binding-a",
    toolOrActionName: "repo-read",
    transport: "mcp",
    riskClass: "read",
    requiresApproval: false,
    allowedRoles: ["admin"],
    allowedTaskTypes: [],
  };
  beforeAll(async () => {
    const target = new NodeURL(databaseUrl!);
    if (
      target.hostname !== "127.0.0.1" ||
      target.pathname !== "/registry_authority_review" ||
      target.username !== "postgres" ||
      target.password ||
      target.search ||
      process.env.SPINE_LOCAL_REGISTRY_TEST_OWNED !== "true"
    )
      throw new Error("Disposable owned local database only");
    admin = new Client({
      connectionString: databaseUrl,
      statement_timeout: 5000,
    });
    await admin.connect();
    await admin.query("CREATE SCHEMA platform; CREATE SCHEMA spine");
    const source = migration("081_neon_workbench_spine_v1.sql");
    const start = source.indexOf("CREATE TABLE IF NOT EXISTS platform.tenants (");
    const end = source.indexOf("\n);", start);
    if (start < 0 || end < start) throw new Error("Missing retained tenant schema");
    await admin.query(source.slice(start, end + 3));
    await admin.query(migration("095_platform_capability_registry.sql"));
  });
  afterAll(async () => {
    await admin?.end();
  });
  beforeEach(async () => {
    await admin.query(
      "TRUNCATE platform.capability_routes,platform.tool_capabilities,platform.semantic_capabilities,spine.connection_binding,platform.tenants CASCADE"
    );
    await admin.query(
      "INSERT INTO platform.tenants(id,canonical_id,name,slug) VALUES ('tenant-a','canonical-a','Fixture A','fixture-a'),('tenant-b','canonical-b','Fixture B','fixture-b')"
    );
    await store().upsertSemantic(canonicalSemantic("repo.read")!);
    await admin.query(`INSERT INTO spine.connection_binding(id,tenant_id,workspace_id,host,provider,transport,capability_version) VALUES
   ('binding-a','tenant-a','workspace-a','fixture','github','mcp','1'),('binding-b','tenant-b','workspace-b','fixture','github','mcp','1')`);
  });
  it("persists then independently reads an exact scoped route", async () => {
    await store().upsertRoute(route, "tenant-a", "workspace-a");
    expect(
      await store().listRoutes({
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
      })
    ).toEqual([route]);
    expect(
      await store().listRoutes({
        tenantId: "tenant-b",
        workspaceId: "workspace-b",
      })
    ).toEqual([]);
  });
  it("cannot move an existing global route id between tenant or workspace", async () => {
    await store().upsertRoute(route, "tenant-a", "workspace-a");
    await expect(
      store().upsertRoute({ ...route, connectionBindingId: "binding-b" }, "tenant-b", "workspace-b")
    ).rejects.toThrow("route_binding_or_identity_conflict");
    expect(
      (
        await admin.query(
          "SELECT tenant_id,workspace_id,connection_binding_id FROM platform.capability_routes"
        )
      ).rows
    ).toEqual([
      {
        tenant_id: "tenant-a",
        workspace_id: "workspace-a",
        connection_binding_id: "binding-a",
      },
    ]);
  });
  it("cannot attach a foreign tenant binding even when its identifier is known", async () => {
    await expect(
      store().upsertRoute({ ...route, connectionBindingId: "binding-b" }, "tenant-a", "workspace-a")
    ).rejects.toThrow("route_binding_or_identity_conflict");
    expect(
      (await admin.query("SELECT count(*)::int AS n FROM platform.capability_routes")).rows[0].n
    ).toBe(0);
  });
  it("filters corrupt preexisting cross-scope rows on both route and binding reads", async () => {
    await admin.query(`INSERT INTO platform.capability_routes(route_id,tenant_id,workspace_id,capability_id,connection_binding_id,tool_or_action_name,transport,risk_class)
   VALUES ('corrupt','tenant-b','workspace-b','repo.read','binding-a','read','mcp','read')`);
    expect(
      await store().listRoutes({
        tenantId: "tenant-b",
        workspaceId: "workspace-b",
      })
    ).toEqual([]);
    expect(
      await store().listBindings({
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
        capabilityId: "repo.read",
      })
    ).toEqual([]);
  });
  it("preserves revoked authorization so the resolver can deny without fallback", async () => {
    await store().upsertRoute(route, "tenant-a", "workspace-a");
    await admin.query(
      "UPDATE spine.connection_binding SET authorization_status='revoked' WHERE id='binding-a'"
    );
    const rows = await store().listBindings({
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      capabilityId: "repo.read",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].authorizationStatus).toBe("revoked");
  });
  it("retains declared native metadata but refuses forged discovered write approval", async () => {
    await store().upsertSemantic(canonicalSemantic("crm.account.update")!);
    const native = TOOL_CAPABILITIES.find((row) => row.id === "hubspot.account.update@2")!;
    await store().upsertTool(native, {
      sourceKind: "iw-native",
      registrationOrigin: "canonical_seed",
      reviewStatus: "approved",
    });
    expect((await store().listTools("crm.account.update"))[0].enabled).toBe(true);
    await store().upsertTool(
      { ...native, riskClass: "read" },
      {
        sourceKind: "iw-native",
        registrationOrigin: "discovered",
        reviewStatus: "approved",
      }
    );
    expect((await store().listTools("crm.account.update"))[0].enabled).toBe(false);
  });
  it("runtime read constrains old enabled records against current L1 even without rewriting them", async () => {
    await store().upsertSemantic(canonicalSemantic("crm.account.update")!);
    const native = TOOL_CAPABILITIES.find((row) => row.id === "hubspot.account.update@2")!;
    await store().upsertTool(native, {
      sourceKind: "iw-native",
      registrationOrigin: "canonical_seed",
      reviewStatus: "approved",
    });
    await admin.query(
      "UPDATE platform.tool_capabilities SET operation='unregistered.delete',enabled=true"
    );
    expect((await store().listTools("crm.account.update"))[0].enabled).toBe(false);
    expect(
      (await admin.query("SELECT enabled FROM platform.tool_capabilities")).rows[0].enabled
    ).toBe(true);
  });
  it("lost independent readback does not report successful registration", async () => {
    const transport: NeonSqlFunction = async (strings, ...values) => {
      if (strings.join("").includes("FROM platform.capability_routes"))
        throw new Error("fixture read unavailable");
      return sql(strings, ...values);
    };
    await expect(
      new NeonCapabilityRegistryStore(transport).upsertRoute(route, "tenant-a", "workspace-a")
    ).rejects.toThrow("fixture read unavailable");
    await store().upsertRoute(route, "tenant-a", "workspace-a");
    expect(
      (await admin.query("SELECT count(*)::int AS n FROM platform.capability_routes")).rows[0].n
    ).toBe(1);
  });
});
