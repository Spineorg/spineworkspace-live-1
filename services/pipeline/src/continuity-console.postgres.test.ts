import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readOperatorReconciliation, handleOperatorReconciliation } from "./operator-reconciliation";
import { readContinuityConsole, handleContinuityConsole } from "./continuity-console";
import type { NeonSqlFunction } from "./canonical/canonical-writer";
const databaseUrl = process.env.SPINE_LOCAL_CONTINUITY_CONSOLE_DATABASE_URL;
if (process.env.SPINE_LOCAL_CONTINUITY_CONSOLE_REQUIRED === "true" && !databaseUrl) throw new Error("Owned local continuity Console database is required");
const suite = databaseUrl ? describe : describe.skip;
function table(file: string, name: string) { const sql = readFileSync(new NodeURL(`../../../sql-migrations/${file}`, import.meta.url), "utf8"); const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${name} (`), end = sql.indexOf("\n);", start); if (start < 0 || end < start) throw new Error("Retained owner DDL missing"); return sql.slice(start, end + 3); }
suite("Continuity Console current owner PostgreSQL proof", () => {
  let client: Client;
  const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
  const sql: NeonSqlFunction = async (strings, ...values) => (await client.query(strings.map((part, index) => part + (index < values.length ? `$${index + 1}` : "")).join(""), values)).rows;
  beforeAll(async () => {
    const target = new NodeURL(databaseUrl!);
    if (target.hostname !== "127.0.0.1" || target.pathname !== "/continuity_console_review" || target.username !== "postgres" || target.password || target.search || process.env.SPINE_LOCAL_CONTINUITY_CONSOLE_OWNED !== "true") throw new Error("Only the owned loopback continuity_console_review database is permitted");
    client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, statement_timeout: 5000 }); await client.connect();
    await client.query("CREATE SCHEMA IF NOT EXISTS platform; CREATE SCHEMA IF NOT EXISTS spine");
    await client.query(table("081_neon_workbench_spine_v1.sql", "platform.tenants")); await client.query(table("091_spine_work_continuity_run.sql", "spine.work_records")); await client.query(table("091_spine_work_continuity_run.sql", "spine.continuity_runs"));
  });
  beforeEach(async () => { await client.query("TRUNCATE spine.continuity_runs,spine.work_records,platform.tenants CASCADE"); await client.query("INSERT INTO platform.tenants(id,canonical_id,name,slug) VALUES('tenant-a','tenant:a','A','a'),('tenant-b','tenant:b','B','b')"); });
  afterAll(async () => { await client?.end(); });
  async function seed(id = "one", values: { tenant?: string; workWorkspace?: string; owner?: string; metadata?: Record<string, unknown>; history?: unknown[] } = {}) {
    await client.query(`INSERT INTO spine.work_records(id,work_id,tenant_id,workspace_id,work_type,title,objective,owner_id,initiator,current_holder) VALUES($1,$1,$2,$3,'task',$4,'Private objective',$5,$5,$5)`, [`work-${id}`, values.tenant ?? scope.tenantId, values.workWorkspace ?? scope.workspaceId, `Fixture Work ${id}`, values.owner ?? scope.principalId]);
    await client.query(`INSERT INTO spine.continuity_runs(id,run_id,tenant_id,work_id,trace_id,correlation_id,intent_source,intent_description,current_stage,status,verification_state,reconciliation_state,metadata,stage_history)
      VALUES($1,$1,$2,$3,'trace','correlation','fixture','Private intent','reconciliation','in_progress','pending_verification','reconciled',$4::jsonb,$5::jsonb)`, [`run-${id}`, values.tenant ?? scope.tenantId, `work-${id}`, JSON.stringify(values.metadata ?? { workspace_id: scope.workspaceId, actor_id: scope.principalId, execution_plan_id: "xpl_fixture", observed_effects: [{ secret: "private fixture" }] }), JSON.stringify(values.history ?? [{ stage: "outcome", entered_at: "2026-11-10T12:00:00Z", actor: "pipeline", outcome: "recorded", private_payload: "never shown" }])]);
  }
  it("reads actual stage and verification states without raw payloads or inferred completion", async () => {
    await seed(); const result = await readContinuityConsole(sql, scope); expect(result.runs).toHaveLength(1); expect(result.runs[0]).toMatchObject({ runId: "run-one", workTitle: "Fixture Work one", status: "in_progress", verificationState: "pending_verification", reconciliationState: "reconciled", completedAt: null, stages: [{ stage: "outcome", outcome: "recorded" }] });
    expect(JSON.stringify(result)).not.toMatch(/Private objective|Private intent|private fixture|never shown/);
  });
  it("excludes foreign tenant, workspace, actor, legacy metadata and current Work ownership", async () => {
    await seed("visible"); await seed("tenant", { tenant: "tenant-b" }); await seed("workspace", { metadata: { workspace_id: "other", actor_id: scope.principalId } }); await seed("actor", { metadata: { workspace_id: scope.workspaceId, actor_id: "other" } }); await seed("legacy", { metadata: {} }); await seed("work-space", { workWorkspace: "other" }); await seed("owner", { owner: "other" });
    expect((await readContinuityConsole(sql, scope)).runs.map(row => row.runId)).toEqual(["run-visible"]);
    await client.query("UPDATE spine.work_records SET owner_id='other' WHERE work_id='work-visible'"); expect((await readContinuityConsole(sql, scope)).runs).toEqual([]);
  });
  it("bounds visible runs and transition history with explicit truncation", async () => {
    const history = Array.from({ length: 49 }, (_, i) => ({ stage: `stage-${i}`, entered_at: "2026-11-10T12:00:00Z" }));
    for (let i = 0; i < 51; i++) await seed(String(i), { history });
    const result = await readContinuityConsole(sql, scope); expect(result.runs).toHaveLength(50); expect(result.truncated).toBe(true); expect(result.runs[0].stages).toHaveLength(48); expect(result.runs[0].stagesTruncated).toBe(true);
  });
  it("operator projection crosses tenants only after independent current grant and excludes business content", async () => {
    await seed("first"); await seed("second", { tenant: "tenant-b", owner: "other" }); await seed("healthy"); await seed("legacy", { metadata: {} });
    await client.query("UPDATE spine.continuity_runs SET status='failed' WHERE run_id <> 'run-healthy'");
    const operator = { tenantId: "ops", workspaceId: "ops-workspace", principalId: "operator" }, now = new Date().toISOString();
    const direct = await readOperatorReconciliation(sql, operator, { role: "operator", verifiedAt: now }); expect(direct.failures).toHaveLength(2); expect(new Set(direct.failures.map(row => row.tenantId)).size).toBe(2);
    expect(JSON.stringify(direct)).not.toMatch(/Private objective|Private intent|Fixture Work|workTitle|observed_effects|private fixture/);
    let reads = 0;
    const grant = { version: "control-console.v1", view: "access", scope: operator, observedAt: now, authority: { role: "observer", grantedAt: now, grantedBy: "reviewed", expiresAt: null }, tenants: [], releases: [], incidents: [], events: [], truncated: false };
    const request = new Request("https://pipeline/internal/operator/reconciliation", { headers: { "x-service-secret": "fixture", "x-tenant-id": operator.tenantId, "x-workspace-id": operator.workspaceId, "x-actor-id": operator.principalId, "x-iw-gateway-assertion": "signed-fixture" } });
    const env = { SERVICE_SECRET: "fixture", HYPERDRIVE: { connectionString: databaseUrl }, TENANTS: { fetch: async (request: Request) => { reads++; expect(request.url).toBe("https://tenants/internal/control-console/access"); return reads === 1 ? Response.json(grant) : Response.json({}, { status: 403 }); } } };
    const response = await handleOperatorReconciliation(request, env); expect(response.status).toBe(200); expect((await response.json() as { failures: unknown[] }).failures).toHaveLength(2);
    const revoked = await handleOperatorReconciliation(request, env); expect(revoked.status).toBe(403); expect(await revoked.json()).not.toHaveProperty("failures");
  });
  it("reports an unavailable old schema instead of empty success", async () => {
    await client.query("ALTER TABLE spine.continuity_runs RENAME COLUMN current_stage TO legacy_stage");
    try {
      const response = await handleContinuityConsole(new Request("https://pipeline/internal/console/continuity", { headers: { "x-service-secret": "fixture", "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-actor-role": "member" } }), { SERVICE_SECRET: "fixture", HYPERDRIVE: { connectionString: databaseUrl } });
      expect(response.status).toBe(503); expect(await response.json()).not.toHaveProperty("runs");
    } finally { await client.query("ALTER TABLE spine.continuity_runs RENAME COLUMN legacy_stage TO current_stage"); }
  });
});
