import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CanonicalSpineWriter, type NeonSqlFunction } from "./canonical-writer";

// Opt-in disposable loopback fixture only. Never use DATABASE_URL or bindings.
const databaseUrl = process.env.SPINE_LOCAL_CANONICAL_TEST_DATABASE_URL;
if (process.env.SPINE_LOCAL_CANONICAL_TEST_REQUIRED === "true" && !databaseUrl)
  throw new Error("Owned local canonical PostgreSQL fixture is required");
const suite = databaseUrl ? describe : describe.skip;
const migration = (name: string) => readFileSync(new NodeURL(`../../../../sql-migrations/${name}`, import.meta.url), "utf8");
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
interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...values: unknown[]): { changes: number };
    get(...values: unknown[]): Record<string, unknown> | undefined;
    all(...values: unknown[]): Record<string, unknown>[];
  };
  close(): void;
}
function outboxFixture() {
  const sqlite = (process as unknown as { getBuiltinModule(name: string): unknown }).getBuiltinModule("node:sqlite") as {
    DatabaseSync: new (file: string) => SqliteDatabase;
  };
  const database = new sqlite.DatabaseSync(":memory:");
  database.exec(table(migration("100_pipeline_outbox_and_tenant_promotion_policy.sql"), "pipeline_outbox_events"));
  const d1 = { prepare(query: string) {
    let values: unknown[] = [];
    const statement = {
      bind(...params: unknown[]) { values = params; return statement; },
      async run() { return { meta: { rows_written: Number(database.prepare(query).run(...values).changes) } }; },
      async first() { return database.prepare(query).get(...values) ?? null; },
      async all() { return { results: database.prepare(query).all(...values) }; },
    };
    return statement;
  } };
  return { database, d1 };
}

suite("admitted canonical events (actual local PostgreSQL + SQLite outbox)", () => {
  let admin: Client;
  let outbox: ReturnType<typeof outboxFixture>;
  const event = { id: "a".repeat(64), hash: "b".repeat(64), workspaceId: "workspace-a" };
  const record = { id: "normalized-a", tenant_id: "tenant-a", type: "account", source_tool: "hubspot",
    source_id: "company-fixture", data: { name: "Fixture company" } };
  const sql: NeonSqlFunction = async (strings, ...values) => {
    const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    try {
      await client.connect();
      const query = strings.map((part, i) => part + (i < values.length ? `$${i + 1}` : "")).join("");
      return (await client.query(query, values)).rows;
    } finally { await client.end(); }
  };
  const writer = (transport: NeonSqlFunction = sql) => new CanonicalSpineWriter(transport, outbox.d1);
  const counts = async () => (await admin.query(`SELECT
    (SELECT count(*)::integer FROM public.spine_entities) AS canonical,
    (SELECT count(*)::integer FROM public.spine_timeline) AS timeline,
    (SELECT count(*)::integer FROM spine.entities) AS projection,
    (SELECT count(*)::integer FROM spine.events) AS events,
    (SELECT count(*)::integer FROM spine.canonical_intake_events) AS receipts`)).rows[0];
  beforeAll(async () => {
    const target = new NodeURL(databaseUrl!);
    if (!['postgres:', 'postgresql:'].includes(target.protocol) || target.hostname !== "127.0.0.1" ||
      target.pathname !== "/canonical_intake_review" || target.search || target.username !== "postgres" ||
      target.password || process.env.SPINE_LOCAL_CANONICAL_TEST_OWNED !== "true")
      throw new Error("An owned disposable local canonical_intake_review database is required");
    admin = new Client({ connectionString: databaseUrl, statement_timeout: 5000 });
    await admin.connect();
    const canonical = migration("080_canonical_spine_entities.sql");
    const projection = migration("081_neon_workbench_spine_v1.sql");
    // Exact retained owner DDL/functions, omitting unrelated vector search tables
    // so this local proof needs no extensions or remote service.
    await admin.query("CREATE SCHEMA IF NOT EXISTS platform; CREATE SCHEMA IF NOT EXISTS spine");
    for (const name of ["spine_entities", "spine_timeline"]) await admin.query(table(canonical, name));
    await admin.query(migration("089_spine_canonical_fields_column.sql"));
    for (const name of ["platform.tenants", "spine.entities", "spine.events"]) await admin.query(table(projection, name));
    const unique = projection.match(/CREATE UNIQUE INDEX IF NOT EXISTS entities_one_current_version_idx[\s\S]*?;/)?.[0];
    if (!unique) throw new Error("Missing retained current projection fence");
    await admin.query(unique);
    await admin.query(migration("106_spine_entities_allow_account_opportunity.sql"));
    await admin.query(storedFunction(projection, "spine.record_event"));
    await admin.query(storedFunction(projection, "spine.write_entity"));
    await admin.query(migration("113_canonical_intake_event_receipts.sql"));
    await admin.query(`CREATE OR REPLACE FUNCTION spine.fixture_reject_projection() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.name = 'Reject projection' THEN RAISE EXCEPTION 'fixture_projection_failure'; END IF; RETURN NEW; END $$;
      DROP TRIGGER IF EXISTS fixture_reject_projection ON spine.entities;
      CREATE TRIGGER fixture_reject_projection BEFORE INSERT ON spine.entities FOR EACH ROW EXECUTE FUNCTION spine.fixture_reject_projection()`);
  });
  beforeEach(async () => {
    outbox = outboxFixture();
    await admin.query("TRUNCATE spine.canonical_intake_events, public.spine_entities, public.spine_timeline, spine.entities, spine.events, platform.tenants CASCADE");
    await admin.query("INSERT INTO platform.tenants(id, canonical_id, name, slug) VALUES ('tenant-a','tenant:a','A','a'), ('tenant-b','tenant:b','B','b')");
  });
  afterEach(() => outbox?.database.close());
  afterAll(async () => { await admin?.end(); });

  it("commits real owner records and independently confirms the workspace projection and stable outbox", async () => {
    const result = await writer().write(record, { inputEvent: event });
    expect(result).toMatchObject({ success: true, version: 1, neon_written: true,
      d1_written: false, intake_receipt_verified: true, input_event_replayed: false, input_event_id: event.id,
      canonical_data: record.data });
    expect(await counts()).toEqual({ canonical: 1, timeline: 1, projection: 1, events: 1, receipts: 1 });
    const projection = (await admin.query("SELECT scope, name, version FROM spine.entities WHERE valid_until IS NULL")).rows[0];
    expect(projection).toEqual({ scope: { workspace_id: "workspace-a" }, name: "Fixture company", version: 1 });
    expect(outbox.database.prepare("SELECT status, id FROM pipeline_outbox_events").all()).toEqual([{ status: "ready", id: result.outbox_id }]);
  });

  it("serializes concurrent duplicates of the first version without duplicate audit or promotion rows", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => writer().write(record, { inputEvent: event })));
    expect(results.every((result) => result.success && result.version === 1)).toBe(true);
    expect(results.filter((result) => !result.input_event_replayed)).toHaveLength(1);
    expect(new Set(results.map((result) => result.outbox_id)).size).toBe(1);
    expect(await counts()).toEqual({ canonical: 1, timeline: 1, projection: 1, events: 1, receipts: 1 });
    expect(outbox.database.prepare("SELECT id FROM pipeline_outbox_events").all()).toHaveLength(1);
  });

  it("returns original accepted contents for changed replay input and rejects corrupted canonical readback", async () => {
    expect((await writer().write(record, { inputEvent: event })).success).toBe(true);
    const replay = await writer().write({ ...record, data: { name: "Changed replay contents" } }, { inputEvent: event });
    expect(replay).toMatchObject({ success: true, input_event_replayed: true, canonical_data: record.data });
    expect(await counts()).toEqual({ canonical: 1, timeline: 1, projection: 1, events: 1, receipts: 1 });
    await admin.query("UPDATE public.spine_entities SET payload = $1 WHERE tenant_id = 'tenant-a'", [JSON.stringify({ name: "Corrupted contents" })]);
    expect(await writer().write(record, { inputEvent: event }))
      .toMatchObject({ success: false, error: "canonical_intake_readback_unconfirmed" });
  });

  it("retains the original hydration binding and observation independently of changed replay metadata", async () => {
    const provenance = { workspaceId: event.workspaceId, bindingId: "nango:hubspot:tenant-a",
      bindingRevision: "2026-11-10T08:00:00.000Z", observedAt: "2026-11-10T08:01:00.000Z" };
    const first = await writer().write({ ...record, workspace_hydration: provenance }, { inputEvent: event });
    expect(first).toMatchObject({ success: true, canonical_hydration: provenance });
    const replay = await writer().write({ ...record, workspace_hydration: { ...provenance,
      bindingRevision: "2026-11-10T09:00:00.000Z", observedAt: "2026-11-10T09:01:00.000Z" } }, { inputEvent: event });
    expect(replay).toMatchObject({ success: true, input_event_replayed: true, canonical_hydration: provenance });
    expect(await counts()).toEqual({ canonical: 1, timeline: 1, projection: 1, events: 1, receipts: 1 });
  });

  it("serializes distinct concurrent events for the same absent canonical identity", async () => {
    const results = await Promise.all([
      writer().write(record, { inputEvent: event }),
      writer().write({ ...record, data: { name: "Second fixture" } }, { inputEvent: { ...event, id: "c".repeat(64), hash: "d".repeat(64) } }),
    ]);
    expect(results.every((result) => result.success)).toBe(true);
    expect(results.map((result) => result.version).sort()).toEqual([1, 2]);
    expect(await counts()).toEqual({ canonical: 2, timeline: 2, projection: 2, events: 2, receipts: 2 });
    expect((await admin.query("SELECT version FROM public.spine_entities WHERE valid_until IS NULL")).rows).toEqual([{ version: 2 }]);
    expect((await admin.query("SELECT version FROM spine.entities WHERE valid_until IS NULL")).rows).toEqual([{ version: 2 }]);
  });

  it.each(["commit", "readback"])("repairs a lost %s acknowledgement by reading the original immutable receipt", async (failure) => {
    let fail = true;
    const interrupted: NeonSqlFunction = async (strings, ...values) => {
      const result = await sql(strings, ...values);
      const isCommit = strings.join("").includes("write_canonical_intake_event");
      if (fail && (failure === "commit" ? isCommit : !isCommit)) { fail = false; throw new Error("fixture_lost_ack"); }
      return result;
    };
    expect((await writer(interrupted).write(record, { inputEvent: event })).success).toBe(false);
    expect(outbox.database.prepare("SELECT id FROM pipeline_outbox_events").all()).toHaveLength(0);
    const replay = await writer().write(record, { inputEvent: event });
    expect(replay).toMatchObject({ success: true, version: 1, input_event_replayed: true });
    expect(await counts()).toEqual({ canonical: 1, timeline: 1, projection: 1, events: 1, receipts: 1 });
    expect(outbox.database.prepare("SELECT id FROM pipeline_outbox_events").all()).toHaveLength(1);
  });

  it("repairs an unavailable D1 handoff without repeating canonical effects", async () => {
    const unavailable = { prepare() { throw new Error("fixture_unavailable"); } };
    const first = await new CanonicalSpineWriter(sql, unavailable).write(record, { inputEvent: event });
    expect(first).toMatchObject({ success: false, error: "canonical_intake_promotion_unconfirmed" });
    expect((await writer().write(record, { inputEvent: event })).success).toBe(true);
    expect(await counts()).toEqual({ canonical: 1, timeline: 1, projection: 1, events: 1, receipts: 1 });
  });

  it("never replaces a newer version or reopens its old sent promotion on older event replay", async () => {
    const first = await writer().write(record, { inputEvent: event });
    outbox.database.prepare("UPDATE pipeline_outbox_events SET status='sent' WHERE id=?").run(first.outbox_id);
    expect((await writer().write({ ...record, data: { name: "Newer fixture" } }, {
      inputEvent: { ...event, id: "c".repeat(64), hash: "d".repeat(64) },
    })).version).toBe(2);
    const replay = await writer().write(record, { inputEvent: event });
    expect(replay).toMatchObject({ success: true, version: 1, input_event_replayed: true, canonical_committed_at: first.canonical_committed_at });
    expect((await admin.query("SELECT name, version FROM spine.entities WHERE valid_until IS NULL")).rows).toEqual([{ name: "Newer fixture", version: 2 }]);
    expect((await admin.query("SELECT name, version FROM public.spine_entities WHERE valid_until IS NULL")).rows).toEqual([{ name: "Newer fixture", version: 2 }]);
    expect(outbox.database.prepare("SELECT status FROM pipeline_outbox_events WHERE id=?").get(first.outbox_id)?.status).toBe("sent");
    expect(await counts()).toEqual({ canonical: 2, timeline: 2, projection: 2, events: 2, receipts: 2 });
  });

  it.each(["hash", "workspace", "canonical"])("rejects reused event identity with changed %s without effects", async (field) => {
    expect((await writer().write(record, { inputEvent: event })).success).toBe(true);
    const result = await writer().write(field === "canonical" ? { ...record, source_id: "other" } : record, {
      inputEvent: { ...event, ...(field === "hash" ? { hash: "c".repeat(64) } : {}),
        ...(field === "workspace" ? { workspaceId: "workspace-other" } : {}) },
    });
    expect(result).toMatchObject({ success: false, error: "canonical_intake_event_conflict" });
    expect(await counts()).toEqual({ canonical: 1, timeline: 1, projection: 1, events: 1, receipts: 1 });
  });

  it("rolls back canonical, timeline and receipt when the actual projection owner fails", async () => {
    const result = await writer().write({ ...record, data: { name: "Reject projection" } }, { inputEvent: event });
    expect(result).toMatchObject({ success: false, error: "canonical_intake_commit_unconfirmed" });
    expect(await counts()).toEqual({ canonical: 0, timeline: 0, projection: 0, events: 0, receipts: 0 });
    expect(outbox.database.prepare("SELECT id FROM pipeline_outbox_events").all()).toHaveLength(0);
    expect((await writer().write(record, { inputEvent: event })).version).toBe(1);
  });

  it("does not claim success or promote without independent record readback", async () => {
    const noReadback: NeonSqlFunction = (strings, ...values) => strings.join("").includes("write_canonical_intake_event")
      ? sql(strings, ...values) : Promise.resolve([]);
    expect(await writer(noReadback).write(record, { inputEvent: event })).toMatchObject({ success: false, error: "canonical_intake_readback_unconfirmed" });
    expect(outbox.database.prepare("SELECT id FROM pipeline_outbox_events").all()).toHaveLength(0);
  });

  it("isolates identical event IDs by tenant and preserves both original receipts", async () => {
    const first = await writer().write(record, { inputEvent: event });
    const other = await writer().write({ ...record, tenant_id: "tenant-b" }, { inputEvent: { ...event, workspaceId: "workspace-b" } });
    expect([first.success, other.success]).toEqual([true, true]);
    expect(first.outbox_id).not.toBe(other.outbox_id);
    expect(first.canonical_id).not.toBe(other.canonical_id);
    expect(await counts()).toEqual({ canonical: 2, timeline: 2, projection: 2, events: 2, receipts: 2 });
  });

  it("keeps receipts immutable and reapplies the additive migration without changing outcomes", async () => {
    await writer().write(record, { inputEvent: event });
    const before = (await admin.query("SELECT * FROM spine.canonical_intake_events")).rows;
    await expect(admin.query("UPDATE spine.canonical_intake_events SET workspace_id='other'")).rejects.toThrow("canonical_intake_receipt_immutable");
    await expect(admin.query("DELETE FROM spine.canonical_intake_events")).rejects.toThrow("canonical_intake_receipt_immutable");
    await admin.query(migration("113_canonical_intake_event_receipts.sql"));
    expect((await admin.query("SELECT * FROM spine.canonical_intake_events")).rows).toEqual(before);
    expect((await writer().write(record, { inputEvent: event })).version).toBe(1);
  });

  it("rejects an existing promotion row with different contents instead of overwriting it", async () => {
    const first = await writer().write(record, { inputEvent: event });
    outbox.database.prepare("UPDATE pipeline_outbox_events SET payload='{}' WHERE id=?").run(first.outbox_id);
    expect(await writer().write(record, { inputEvent: event })).toMatchObject({ success: false, error: "canonical_intake_promotion_unconfirmed" });
    expect(outbox.database.prepare("SELECT payload FROM pipeline_outbox_events WHERE id=?").get(first.outbox_id)?.payload).toBe("{}");
    expect(await counts()).toEqual({ canonical: 1, timeline: 1, projection: 1, events: 1, receipts: 1 });
  });
});
