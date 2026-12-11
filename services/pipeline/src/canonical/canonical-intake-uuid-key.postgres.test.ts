import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Production's public.spine_entities predates 080: 001 created `id UUID`, and
// 080's `CREATE TABLE IF NOT EXISTS` never replaced it. Fresh databases get 080's
// `id TEXT`. Migration 113 must follow the owner's actual key type in both
// shapes and never convert it. Opt-in disposable loopback fixture only.
const databaseUrl = process.env.SPINE_LOCAL_CANONICAL_UUID_TEST_DATABASE_URL;
if (process.env.SPINE_LOCAL_CANONICAL_TEST_REQUIRED === "true" && !databaseUrl)
  throw new Error("Owned local canonical UUID-key PostgreSQL fixture is required");
const suite = databaseUrl ? describe : describe.skip;
const migration = (name: string) =>
  readFileSync(new NodeURL(`../../../../sql-migrations/${name}`, import.meta.url), "utf8");
function table(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${name} (`);
  const end = sql.indexOf("\n);", start);
  if (start < 0 || end < start) throw new Error(`Missing actual schema ${name}`);
  return sql.slice(start, end + 3);
}
function storedFunction(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  const end = sql.indexOf("\n$$;", start);
  if (start < 0 || end < start) throw new Error(`Missing actual function ${name}`);
  return sql.slice(start, end + 4);
}
const hex = (c: string) => c.repeat(64);

suite("canonical intake receipts on a production-shaped UUID entity key", () => {
  let admin: Client;
  beforeAll(async () => {
    const target = new NodeURL(databaseUrl!);
    if (target.protocol !== "postgresql:" || target.hostname !== "127.0.0.1" ||
      target.pathname !== "/canonical_intake_uuid_review" || target.search || target.username !== "postgres" ||
      target.password || process.env.SPINE_LOCAL_CANONICAL_TEST_OWNED !== "true")
      throw new Error("An owned disposable canonical_intake_uuid_review loopback database is required");
    admin = new Client({ connectionString: databaseUrl, statement_timeout: 5000 });
    await admin.connect();
    await admin.query(`DROP SCHEMA IF EXISTS spine CASCADE; DROP SCHEMA IF EXISTS platform CASCADE;
      DROP TABLE IF EXISTS public.spine_entities, public.spine_timeline CASCADE;
      CREATE SCHEMA platform; CREATE SCHEMA spine`);
    const canonical = migration("080_canonical_spine_entities.sql");
    const projection = migration("081_neon_workbench_spine_v1.sql");
    const entities = table(canonical, "spine_entities");
    const uuidEntities = entities.replace(/\n(\s*)id(\s+)TEXT PRIMARY KEY/, "\n$1id$2UUID PRIMARY KEY");
    if (uuidEntities === entities) throw new Error("Fixture could not reproduce the production UUID key");
    await admin.query(uuidEntities);
    await admin.query(table(canonical, "spine_timeline"));
    await admin.query(migration("089_spine_canonical_fields_column.sql"));
    for (const name of ["platform.tenants", "spine.entities", "spine.events"]) await admin.query(table(projection, name));
    const unique = projection.match(/CREATE UNIQUE INDEX IF NOT EXISTS entities_one_current_version_idx[\s\S]*?;/)?.[0];
    if (!unique) throw new Error("Missing retained current projection fence");
    await admin.query(unique);
    await admin.query(migration("106_spine_entities_allow_account_opportunity.sql"));
    await admin.query(storedFunction(projection, "spine.record_event"));
    await admin.query(storedFunction(projection, "spine.write_entity"));
    await admin.query("INSERT INTO platform.tenants(id, canonical_id, name, slug) VALUES ('tenant-a','tenant:a','A','a')");
  });
  afterAll(async () => { await admin?.end(); });

  const write = (eventId: string) =>
    admin.query(
      "SELECT event_receipt, replayed FROM spine.write_canonical_intake_event($1,$2,$3,$4,$5,$6::jsonb)",
      ["tenant-a", "workspace-a", eventId, hex("e"), `intake-${eventId}`, JSON.stringify({
        tenant_id: "tenant-a", canonical_id: "hubspot:company:1", entity_type: "Account",
        name: "Fixture company", status: "active", data: { domain: "fixture.example" }, source_connector: "hubspot",
        source_record_id: "1", actor_id: "pipeline", correlation_id: "corr-1",
      })]
    );

  it("creates the receipt table with the entity key type the owner actually uses", async () => {
    await admin.query(migration("113_canonical_intake_event_receipts.sql"));
    const types = (await admin.query(
      `SELECT table_schema || '.' || table_name || '.' || column_name AS col, data_type FROM information_schema.columns
       WHERE (table_schema, table_name, column_name) IN (('public','spine_entities','id'),('spine','canonical_intake_events','entity_id'))
       ORDER BY 1`)).rows;
    expect(types).toEqual([
      { col: "public.spine_entities.id", data_type: "uuid" },
      { col: "spine.canonical_intake_events.entity_id", data_type: "uuid" },
    ]);
  });

  it("writes one canonical version with a referentially valid receipt and replays without a second version", async () => {
    const first = (await write(hex("a"))).rows[0];
    expect(first.replayed).toBe(false);
    const entity = (await admin.query("SELECT id::text AS id, version FROM public.spine_entities")).rows;
    expect(entity).toHaveLength(1);
    expect(first.event_receipt.entity_id).toBe(entity[0].id);
    expect(first.event_receipt.entity_version).toBe(1);
    const replay = (await write(hex("a"))).rows[0];
    expect(replay.replayed).toBe(true);
    expect(replay.event_receipt).toEqual(first.event_receipt);
    expect((await admin.query("SELECT count(*)::int AS n FROM public.spine_entities")).rows[0].n).toBe(1);
    await expect(admin.query("DELETE FROM public.spine_entities")).rejects.toThrow(/foreign key/);
  });

  it("reapplies without changing the owner key or existing receipts", async () => {
    const before = (await admin.query("SELECT * FROM spine.canonical_intake_events")).rows;
    await admin.query(migration("113_canonical_intake_event_receipts.sql"));
    expect((await admin.query("SELECT * FROM spine.canonical_intake_events")).rows).toEqual(before);
    expect((await admin.query(
      "SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='spine_entities' AND column_name='id'"
    )).rows[0].data_type).toBe("uuid");
  });
});
