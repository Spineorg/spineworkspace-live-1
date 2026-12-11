import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CanonicalSpineWriter, type NeonSqlFunction } from "./canonical/canonical-writer";
import { readContextGraph, readWorkspaceCanonicalEntity } from "./context-graph";
const databaseUrl = process.env.SPINE_LOCAL_GRAPH_TEST_DATABASE_URL;
if (process.env.SPINE_LOCAL_GRAPH_TEST_REQUIRED === "true" && !databaseUrl) throw new Error("Owned local graph PostgreSQL fixture is required");
const suite = databaseUrl ? describe : describe.skip;
const migration = (name: string) => readFileSync(new NodeURL(`../../../sql-migrations/${name}`, import.meta.url), "utf8");
function table(sql: string, name: string) { const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${name} (`), end = sql.indexOf("\n);", start); if (start < 0 || end < start) throw new Error(`Missing owner table ${name}`); return sql.slice(start, end + 3); }
function storedFunction(sql: string, name: string) { const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`), end = sql.indexOf("\n$$;", start); if (start < 0 || end < start) throw new Error(`Missing owner function ${name}`); return sql.slice(start, end + 4); }
suite("workspace graph from actual PostgreSQL admission receipts", () => {
  let admin: Client, serial = 0;
  const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
  const sql: NeonSqlFunction = async (strings, ...values) => (await admin.query(strings.map((part, index) => part + (index < values.length ? `$${index + 1}` : "")).join(""), values)).rows;
  beforeAll(async () => {
    const target = new NodeURL(databaseUrl!);
    if (target.protocol !== "postgresql:" || target.hostname !== "127.0.0.1" || target.pathname !== "/context_graph_review" || target.username !== "postgres" || target.password || target.search || process.env.SPINE_LOCAL_GRAPH_TEST_OWNED !== "true") throw new Error("An owned disposable context_graph_review loopback database is required");
    admin = new Client({ connectionString: databaseUrl, statement_timeout: 5000 }); await admin.connect();
    const canonical = migration("080_canonical_spine_entities.sql"), projection = migration("081_neon_workbench_spine_v1.sql");
    await admin.query("CREATE SCHEMA IF NOT EXISTS platform; CREATE SCHEMA IF NOT EXISTS spine");
    for (const name of ["spine_entities", "spine_timeline", "spine_relationships"]) await admin.query(table(canonical, name));
    await admin.query(migration("089_spine_canonical_fields_column.sql"));
    for (const name of ["platform.tenants", "spine.entities", "spine.events"]) await admin.query(table(projection, name));
    const unique = projection.match(/CREATE UNIQUE INDEX IF NOT EXISTS entities_one_current_version_idx[\s\S]*?;/)?.[0]; if (!unique) throw new Error("Missing current projection constraint"); await admin.query(unique);
    await admin.query(migration("106_spine_entities_allow_account_opportunity.sql"));
    await admin.query(storedFunction(projection, "spine.record_event")); await admin.query(storedFunction(projection, "spine.write_entity"));
    await admin.query(migration("113_canonical_intake_event_receipts.sql"));
  });
  beforeEach(async () => { serial = 0; await admin.query("TRUNCATE spine.canonical_intake_events, public.spine_entities, public.spine_timeline, public.spine_relationships, spine.entities, spine.events, platform.tenants CASCADE"); await admin.query("INSERT INTO platform.tenants(id,canonical_id,name,slug) VALUES ('tenant-a','tenant:a','A','a'),('tenant-b','tenant:b','B','b')"); });
  afterAll(async () => { await admin?.end(); });
  async function admit(sourceId: string, workspaceId = scope.workspaceId, tenantId = scope.tenantId, name = sourceId) {
    const eventId = (++serial).toString(16).padStart(64, "0");
    const result = await new CanonicalSpineWriter(sql).write({ id: sourceId, tenant_id: tenantId, type: "account", source_tool: "fixture", source_id: sourceId, data: { name } }, { inputEvent: { id: eventId, hash: eventId, workspaceId } });
    expect(result.success).toBe(true); expect(result.intake_receipt_verified).toBe(true); return result.canonical_id;
  }
  async function relate(id: string, from: string, to: string, tenantId = scope.tenantId) { await admin.query("INSERT INTO public.spine_relationships(id,tenant_id,from_canonical_id,from_type,to_canonical_id,to_type,relation_type,valid_from,created_at) VALUES ($1,$2,$3,'Account',$4,'Account','depends_on',1,1)", [id, tenantId, from, to]); }
  it("includes only exact-workspace admitted current nodes and edges with both admitted endpoints", async () => {
    const a = await admit("one"), b = await admit("two"), foreign = await admit("foreign", "workspace-b"), tenant = await admit("tenant-other", scope.workspaceId, "tenant-b");
    await relate("allowed", a, b); await relate("foreign-workspace", a, foreign); await relate("foreign-tenant", a, tenant); await relate("wrong-edge-tenant", a, b, "tenant-b");
    const graph = await readContextGraph(sql, scope);
    expect(graph.nodes.map(node => node.id).sort()).toEqual([a, b].sort()); expect(graph.edges.map(edge => edge.id)).toEqual(["allowed"]);
    expect(JSON.stringify(graph)).not.toContain("tenant-other");
  });
  it("does not expose tenant-only legacy canonical rows or historical admission from another current workspace version", async () => {
    const a = await admit("one"); await admit("one", "workspace-b", scope.tenantId, "New workspace version");
    await admin.query("INSERT INTO public.spine_entities(id,canonical_id,entity_type,tenant_id,version,name,valid_from,created_at,updated_at) VALUES ('legacy','legacy','Account','tenant-a',1,'Legacy private',1,1,1)");
    const graph = await readContextGraph(sql, scope); expect(graph.nodes).toEqual([]); expect(graph.edges).toEqual([]);
    const other = await readContextGraph(sql, { ...scope, workspaceId: "workspace-b" }); expect(other.nodes).toHaveLength(1); expect(other.nodes[0]).toMatchObject({ id: a, label: "New workspace version", version: 2 });
  });
  it("fails closed for a projection with conflicting workspace scope", async () => {
    await admit("one"); await admin.query("UPDATE spine.entities SET scope = jsonb_build_object('workspace_id','foreign')");
    expect((await readContextGraph(sql, scope)).nodes).toEqual([]);
  });
  it("reads one bounded canonical payload only after matching workspace admission, with no legacy related layers", async () => {
    const canonical = await admit("one");
    const entity = await readWorkspaceCanonicalEntity(sql, scope, canonical);
    expect(entity?.entity).toMatchObject({ id: canonical, label: "one", data: { name: "one" } });
    expect(entity).not.toHaveProperty("memory"); expect(entity).not.toHaveProperty("knowledge");
    expect((await readWorkspaceCanonicalEntity(sql, scope, "one"))?.entity.id).toBe(canonical);
    expect(await readWorkspaceCanonicalEntity(sql, { ...scope, workspaceId: "other" }, canonical)).toBeNull();
    expect(await readWorkspaceCanonicalEntity(sql, scope, "not-admitted")).toBeNull();
  });
  it("returns a truthful bounded graph with truncation when more than 100 admitted records exist", async () => {
    for (let index = 0; index < 101; index++) await admit(`record-${index}`);
    const graph = await readContextGraph(sql, scope); expect(graph.nodes).toHaveLength(100); expect(graph.truncated).toBe(true);
  });
});
