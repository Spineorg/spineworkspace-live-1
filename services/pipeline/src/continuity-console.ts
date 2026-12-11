import { parseContinuityConsoleEvidence, type ContinuityConsoleEvidence } from "@spineworkspace/contracts";
import { createCanonicalSql, hasCanonicalDatabase, type CanonicalDatabaseEnv } from "./canonical/sql-client";
import type { NeonSqlFunction } from "./canonical/canonical-writer";
type Scope = ContinuityConsoleEvidence["scope"];
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
/** Actual retained 091 owner projection; inaccessible and tenant-only legacy rows are excluded. */
export async function readContinuityConsole(sql: NeonSqlFunction, scope: Scope): Promise<ContinuityConsoleEvidence> {
  const rows = await sql`WITH visible AS (
    SELECT r.*, w.title AS work_title FROM spine.continuity_runs r
      JOIN spine.work_records w ON w.work_id = r.work_id AND w.tenant_id = r.tenant_id
    WHERE r.tenant_id = ${scope.tenantId} AND r.metadata ->> 'workspace_id' = ${scope.workspaceId}
      AND r.metadata ->> 'actor_id' = ${scope.principalId} AND w.workspace_id = ${scope.workspaceId} AND w.owner_id = ${scope.principalId}
    ORDER BY r.updated_at DESC, r.run_id LIMIT 51
  ), bounded AS (SELECT * FROM visible ORDER BY updated_at DESC, run_id LIMIT 50)
  SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'runId', r.run_id, 'workId', r.work_id, 'workTitle', r.work_title, 'currentStage', r.current_stage, 'status', r.status,
    'capabilityId', r.capability_id, 'planId', r.metadata ->> 'execution_plan_id', 'executionId', r.execution_id, 'receiptId', r.reconciliation_id,
    'verificationState', r.verification_state, 'reconciliationState', r.reconciliation_state,
    'startedAt', r.started_at, 'updatedAt', r.updated_at, 'completedAt', r.completed_at, 'verifiedAt', r.verified_at, 'reconciledAt', r.reconciled_at, 'canonicalRefreshAt', r.canonical_refresh_at,
    'stages', COALESCE((SELECT jsonb_agg(jsonb_build_object('stage', item ->> 'stage', 'enteredAt', item ->> 'entered_at', 'outcome', item ->> 'outcome') ORDER BY ordinality)
      FROM (SELECT item, ordinality FROM jsonb_array_elements(r.stage_history) WITH ORDINALITY AS h(item, ordinality) ORDER BY ordinality LIMIT 48) history), '[]'::jsonb),
    'stagesTruncated', jsonb_array_length(r.stage_history) > 48
  ) ORDER BY r.updated_at DESC, r.run_id) FROM bounded r), '[]'::jsonb) AS runs,
  ((SELECT count(*) FROM visible) > 50) AS truncated`;
  if (rows.length !== 1) throw new Error("continuity_owner_read_unconfirmed");
  const evidence = parseContinuityConsoleEvidence({ ...rows[0], version: "continuity-console.v1", scope, observedAt: new Date().toISOString() }, scope);
  if (!evidence) throw new Error("continuity_owner_evidence_invalid"); return evidence;
}
export async function handleContinuityConsole(request: Request, env: CanonicalDatabaseEnv & { SERVICE_SECRET?: string }): Promise<Response> {
  if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET) return reply({ error: "forbidden" }, 403);
  const scope = { tenantId: request.headers.get("x-tenant-id") ?? "", workspaceId: request.headers.get("x-workspace-id") ?? "", principalId: request.headers.get("x-actor-id") ?? "" };
  if (!Object.values(scope).every(value => value.trim().length > 0 && value.length <= 240) || !["owner", "admin", "member", "manager", "analyst", "operator"].includes(request.headers.get("x-actor-role") ?? "")) return reply({ error: "forbidden" }, 403);
  const url = new URL(request.url); if (url.pathname !== "/internal/console/continuity" || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  if (!hasCanonicalDatabase(env)) return reply({ error: "continuity_owner_unavailable" }, 503);
  try { return reply(await readContinuityConsole(await createCanonicalSql(env), scope)); }
  catch { return reply({ error: "continuity_owner_unavailable" }, 503); }
}
