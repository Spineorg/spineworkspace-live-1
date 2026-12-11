import { createCanonicalSql, type CanonicalDatabaseEnv } from "../canonical/sql-client";

interface ResumeEnv extends CanonicalDatabaseEnv {
  SERVICE_SECRET?: string | { get(): Promise<string> };
}
const text = (value: string | null): value is string => Boolean(value && value.length <= 240);
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } });

/** Exact persisted promotion read; no tenant-wide history or raw source payload is exposed. */
export async function readWorkResumption(request: Request, env: ResumeEnv): Promise<Response> {
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  try {
    const secret = typeof env.SERVICE_SECRET === "string" ? env.SERVICE_SECRET : await env.SERVICE_SECRET?.get();
    if (!secret || request.headers.get("x-service-secret") !== secret) return reply({ error: "forbidden" }, 403);
    const tenantId = request.headers.get("x-tenant-id");
    const workspaceId = request.headers.get("x-workspace-id");
    const actorId = request.headers.get("x-actor-id");
    const params = new URL(request.url).searchParams;
    const workId = params.get("work_id");
    const planId = params.get("plan_id");
    const executionId = params.get("execution_id");
    const receiptId = params.get("receipt_id");
    const planHash = params.get("plan_hash");
    const keys = ["work_id", "plan_id", "execution_id", "receipt_id", "plan_hash"];
    if (!text(tenantId) || !text(workspaceId) || !text(actorId) || !text(workId) || !text(executionId) || !text(receiptId) ||
      !planId || !/^xpl_[\w-]{1,150}$/.test(planId) || !planHash || !/^[a-f0-9]{64}$/.test(planHash) ||
      [...params.keys()].some((key) => !keys.includes(key)) || keys.some((key) => params.getAll(key).length !== 1))
      return reply({ error: "invalid_resumption_scope" }, 400);
    const sql = await createCanonicalSql(env);
    const rows = await sql`
      SELECT run_id, tenant_id, work_id, execution_id, reconciliation_id, reconciliation_state,
             metadata->>'workspace_id' AS workspace_id, metadata->>'actor_id' AS actor_id,
             metadata->>'execution_plan_id' AS execution_plan_id, metadata->>'plan_hash' AS plan_hash
      FROM spine.continuity_runs
      WHERE tenant_id = ${tenantId} AND work_id = ${workId} AND execution_id = ${executionId}
        AND reconciliation_id = ${receiptId} AND reconciliation_state = 'reconciled'
        AND metadata->>'workspace_id' = ${workspaceId} AND metadata->>'actor_id' = ${actorId}
        AND metadata->>'execution_plan_id' = ${planId} AND metadata->>'plan_hash' = ${planHash}
      ORDER BY reconciled_at DESC NULLS LAST, run_id LIMIT 2
    `;
    if (rows.length > 1) return reply({ error: "resumption_authority_ambiguous" }, 409);
    const row = rows[0];
    const scope = { tenantId, workspaceId, actorId };
    if (!row) return reply({ scope, workId, planId, planHash, executionId, receiptId, state: "pending", continuityRunId: null });
    if (typeof row.run_id !== "string" || !row.run_id || row.run_id.length > 240 || row.tenant_id !== tenantId ||
      row.workspace_id !== workspaceId || row.actor_id !== actorId || row.work_id !== workId || row.execution_plan_id !== planId ||
      row.plan_hash !== planHash || row.execution_id !== executionId || row.reconciliation_id !== receiptId || row.reconciliation_state !== "reconciled")
      return reply({ error: "resumption_readback_invalid" }, 503);
    return reply({ scope, workId, planId, planHash, executionId, receiptId, state: "ready", continuityRunId: row.run_id });
  } catch { return reply({ error: "resumption_store_unavailable" }, 503); }
}
