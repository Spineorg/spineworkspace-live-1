import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CanonicalSpineWriter, type NeonSqlFunction } from "./canonical/canonical-writer";
import { readPersonalIntakeReceipt } from "./personal-intake-read";
import { personalIntakeIdentity, type PersonalHubSpotIntakeRow } from "@spineworkspace/capability";
const databaseUrl = process.env.SPINE_LOCAL_PERSONAL_TEST_DATABASE_URL;
if (process.env.SPINE_LOCAL_PERSONAL_TEST_REQUIRED === "true" && !databaseUrl)
  throw new Error("Owned local graph PostgreSQL fixture is required");
const suite = databaseUrl ? describe : describe.skip;
const migration = (name: string) =>
  readFileSync(new NodeURL(`../../../sql-migrations/${name}`, import.meta.url), "utf8");
function table(sql: string, name: string) {
  const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${name} (`),
    end = sql.indexOf("\n);", start);
  if (start < 0 || end < start) throw new Error(`Missing owner table ${name}`);
  return sql.slice(start, end + 3);
}
function storedFunction(sql: string, name: string) {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`),
    end = sql.indexOf("\n$$;", start);
  if (start < 0 || end < start) throw new Error(`Missing owner function ${name}`);
  return sql.slice(start, end + 4);
}
suite("personal intake from actual PostgreSQL immutable receipts", () => {
  let admin: Client;

  const sql: NeonSqlFunction = async (strings, ...values) =>
    (
      await admin.query(
        strings
          .map((part, index) => part + (index < values.length ? `$${index + 1}` : ""))
          .join(""),
        values
      )
    ).rows;
  beforeAll(async () => {
    const target = new NodeURL(databaseUrl!);
    if (
      target.protocol !== "postgresql:" ||
      target.hostname !== "127.0.0.1" ||
      target.pathname !== "/personal_intake_review" ||
      target.username !== "postgres" ||
      target.password ||
      target.search ||
      process.env.SPINE_LOCAL_PERSONAL_TEST_OWNED !== "true"
    )
      throw new Error("An owned disposable personal_intake_review loopback database is required");
    admin = new Client({ connectionString: databaseUrl, statement_timeout: 5000 });
    await admin.connect();
    const canonical = migration("080_canonical_spine_entities.sql"),
      projection = migration("081_neon_workbench_spine_v1.sql");
    await admin.query("CREATE SCHEMA IF NOT EXISTS platform; CREATE SCHEMA IF NOT EXISTS spine");
    for (const name of ["spine_entities", "spine_timeline", "spine_relationships"])
      await admin.query(table(canonical, name));
    await admin.query(migration("089_spine_canonical_fields_column.sql"));
    for (const name of ["platform.tenants", "spine.entities", "spine.events"])
      await admin.query(table(projection, name));
    const unique = projection.match(
      /CREATE UNIQUE INDEX IF NOT EXISTS entities_one_current_version_idx[\s\S]*?;/
    )?.[0];
    if (!unique) throw new Error("Missing current projection constraint");
    await admin.query(unique);
    await admin.query(migration("106_spine_entities_allow_account_opportunity.sql"));
    await admin.query(storedFunction(projection, "spine.record_event"));
    await admin.query(storedFunction(projection, "spine.write_entity"));
    await admin.query(migration("113_canonical_intake_event_receipts.sql"));
  });
  beforeEach(async () => {
    await admin.query(
      "TRUNCATE spine.canonical_intake_events,public.spine_entities,public.spine_timeline,public.spine_relationships,spine.entities,spine.events,platform.tenants CASCADE"
    );
    await admin.query(
      "INSERT INTO platform.tenants(id,canonical_id,name,slug) VALUES('tenant-a','tenant:a','A','a')"
    );
  });
  afterAll(async () => {
    await admin?.end();
  });
  async function fixture(): Promise<PersonalHubSpotIntakeRow> {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      grantId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      intentId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      traceId = `personal-intake:${id}`;
    const envelope = JSON.stringify({
      message_version: 1,
      stage: "analyze",
      source: "hubspot",
      source_type: "connector_sync",
      tenant_id: "tenant-a",
      payload: {
        _entity_type: "account",
        _tenant_id: "tenant-a",
        _source_id: "71021",
        _hubspot_portal_id: "42",
        name: "Fixture company",
      },
      metadata: {
        trace_id: traceId,
        attempt: 0,
        received_at: "2026-11-10T12:00:00Z",
        extracted_at: "2026-11-10T12:00:00Z",
        workspace_id: "workspace-a",
        actor_id: "actor-a",
        binding_id: grantId,
        personal_intake: {
          activationId: id,
          workId: "work-a",
          grantId,
          intentId,
          intentVersion: 1,
          portalId: "42",
          companyId: "71021",
        },
      },
    });
    const identity = await personalIntakeIdentity(
      envelope,
      { tenantId: "tenant-a", workspaceId: "workspace-a" },
      traceId
    );
    return {
      id,
      tenant_id: "tenant-a",
      workspace_id: "workspace-a",
      actor_id: "actor-a",
      grant_id: grantId,
      intent_id: intentId,
      intent_version: 1,
      portal_id: "42",
      company_id: "71021",
      work_id: "work-a",
      trace_id: traceId,
      state: "queued",
      claim_id: null,
      lease_until: null,
      envelope_json: envelope,
      envelope_hash: identity.hash,
      intake_event_id: identity.id,
      last_error: null,
      created_at: "2026-11-10T12:00:00Z",
      updated_at: "2026-11-10T12:00:00Z",
    };
  }
  async function admit(row: PersonalHubSpotIntakeRow, correlationId = row.trace_id) {
    return new CanonicalSpineWriter(sql).write(
      {
        id: "71021",
        tenant_id: row.tenant_id,
        type: "account",
        source_tool: "hubspot",
        source_id: "71021",
        data: { name: "Fixture company" },
      },
      {
        identitySourceId: "hubspot:42:71021",
        correlation_id: correlationId,
        inputEvent: {
          id: row.intake_event_id!,
          hash: row.envelope_hash!,
          workspaceId: row.workspace_id,
        },
      }
    );
  }
  it("returns no proof until the exact canonical transaction and projection have committed", async () => {
    const row = await fixture();
    expect(await readPersonalIntakeReceipt(sql, row)).toBeNull();
    const admitted = await admit(row);
    expect(admitted.success).toBe(true);
    const receipt = await readPersonalIntakeReceipt(sql, row);
    expect(receipt).toMatchObject({
      eventId: row.intake_event_id,
      eventHash: row.envelope_hash,
      canonicalId: admitted.canonical_id,
      entityVersion: 1,
      projectionVersion: 1,
    });
    expect(typeof receipt?.committedAt).toBe("string");
  });
  it("reads the same immutable receipt after duplicate admission without another entity version", async () => {
    const row = await fixture();
    await admit(row);
    const first = await readPersonalIntakeReceipt(sql, row);
    expect((await admit(row)).input_event_replayed).toBe(true);
    expect(await readPersonalIntakeReceipt(sql, row)).toEqual(first);
    expect(
      (await admin.query("SELECT count(*) count FROM public.spine_entities")).rows[0].count
    ).toBe("1");
  });
  it("rejects an event with the wrong retained Work correlation even if the event hash matches", async () => {
    const row = await fixture();
    expect((await admit(row, "different-trace")).success).toBe(true);
    expect(await readPersonalIntakeReceipt(sql, row)).toBeNull();
  });
  it("requires the retained workspace projection version and exact source record", async () => {
    const row = await fixture();
    await admit(row);
    await admin.query("UPDATE spine.entities SET scope=jsonb_build_object('workspace_id','other')");
    expect(await readPersonalIntakeReceipt(sql, row)).toBeNull();
  });
  it("does not certify a synthetic executor claim without a retained immutable receipt", async () => {
    const row = await fixture();
    await admin.query(
      "INSERT INTO public.spine_entities(id,canonical_id,entity_type,tenant_id,version,name,valid_from,created_at,updated_at) VALUES('legacy','legacy','Account','tenant-a',1,'Legacy',1,1,1)"
    );
    expect(await readPersonalIntakeReceipt(sql, row)).toBeNull();
  });
});
