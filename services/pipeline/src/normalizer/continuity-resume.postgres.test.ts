import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readWorkResumption } from "./continuity-resume";

const connectionString = process.env.SPINE_LOCAL_CONTINUITY_TEST_DATABASE_URL;
if (process.env.SPINE_LOCAL_CONTINUITY_TEST_REQUIRED === "true" && !connectionString)
  throw new Error("The owned local continuity database is required");
const suite = connectionString ? describe : describe.skip;
function table(file: string, name: string) {
  const sql = readFileSync(new URL(`../../../../sql-migrations/${file}`, import.meta.url), "utf8");
  const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${name} (`), end = sql.indexOf("\n);", start);
  if (start < 0 || end < start) throw new Error("Retained owner DDL missing");
  return sql.slice(start, end + 3);
}
suite("Work resumption from actual local PostgreSQL owner records", () => {
  let client: Client;
  const hash = "a".repeat(64);
  const metadata = { workspace_id: "workspace", actor_id: "actor", execution_plan_id: "xpl_fixture", plan_hash: hash };
  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (target.hostname !== "127.0.0.1" || target.pathname !== "/continuity_resume_review" || target.username !== "postgres" ||
      target.password || target.search || process.env.SPINE_LOCAL_CONTINUITY_TEST_OWNED !== "true")
      throw new Error("Only the owned disposable loopback continuity database is permitted");
    client = new Client({ connectionString, connectionTimeoutMillis: 5_000, statement_timeout: 5_000 }); await client.connect();
    await client.query("CREATE SCHEMA IF NOT EXISTS platform; CREATE SCHEMA IF NOT EXISTS spine");
    await client.query(table("081_neon_workbench_spine_v1.sql", "platform.tenants"));
    await client.query(table("091_spine_work_continuity_run.sql", "spine.work_records"));
    await client.query(table("091_spine_work_continuity_run.sql", "spine.continuity_runs"));
  });
  beforeEach(async () => {
    await client.query("DELETE FROM spine.continuity_runs WHERE tenant_id = 'fixture-resume'; DELETE FROM spine.work_records WHERE tenant_id = 'fixture-resume'");
    await client.query("INSERT INTO platform.tenants(id,canonical_id,name,slug) VALUES('fixture-resume','fixture:resume','Fixture','fixture-resume') ON CONFLICT(id) DO NOTHING");
    await client.query(`INSERT INTO spine.work_records(id,work_id,tenant_id,workspace_id,work_type,title,objective,owner_id,initiator,current_holder)
      VALUES('fixture-work','work','fixture-resume','workspace','task','Continue existing Work','Fixture objective','actor','actor','actor')`);
    await client.query(`INSERT INTO spine.continuity_runs(id,run_id,tenant_id,work_id,trace_id,correlation_id,intent_source,intent_description,
      execution_id,reconciliation_id,reconciliation_state,reconciled_at,metadata)
      VALUES('fixture-run','run-fixture','fixture-resume','work','trace','correlation','fixture','Fixture continuation','execution','receipt','reconciled',NOW(),$1::jsonb)`, [JSON.stringify(metadata)]);
  });
  afterAll(async () => { await client?.end(); });
  const read = (extra: Record<string, string> = {}) => readWorkResumption(new Request(
    `https://pipeline/v1/continuity-resume?work_id=work&plan_id=xpl_fixture&execution_id=execution&receipt_id=receipt&plan_hash=${hash}`,
    { headers: { "x-service-secret": "fixture-secret", "x-tenant-id": "fixture-resume", "x-workspace-id": "workspace", "x-actor-id": "actor", ...extra } }),
    { SERVICE_SECRET: "fixture-secret", HYPERDRIVE: { connectionString } });
  it("rehydrates the exact persisted promotion without replacing its Work record", async () => {
    const response = await read(); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ workId: "work", state: "ready", continuityRunId: "run-fixture" });
    expect((await client.query("SELECT count(*)::integer AS count FROM spine.work_records WHERE tenant_id='fixture-resume'")).rows[0].count).toBe(1);
  });
  it.each(["workspace_id", "actor_id", "execution_plan_id", "plan_hash"])("does not rehydrate a record with a different %s", async (field) => {
    await client.query("UPDATE spine.continuity_runs SET metadata=$1::jsonb WHERE id='fixture-run'", [JSON.stringify({ ...metadata, [field]: "other" })]);
    expect(await (await read()).json()).toMatchObject({ state: "pending", continuityRunId: null });
  });
  it("does not infer workspace ownership from a historical record lacking scoped metadata", async () => {
    await client.query("UPDATE spine.continuity_runs SET metadata='{}'::jsonb WHERE id='fixture-run'");
    expect(await (await read()).json()).toMatchObject({ state: "pending", continuityRunId: null });
  });
});
