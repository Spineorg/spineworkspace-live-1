import { parseControlEvidence, parseOperatorReconciliation, type OperatorReconciliationEvidence } from "@spineworkspace/contracts";
import { createCanonicalSql, hasCanonicalDatabase, type CanonicalDatabaseEnv } from "./canonical/sql-client";
import type { NeonSqlFunction } from "./canonical/canonical-writer";
type Scope = OperatorReconciliationEvidence["scope"];
export interface OperatorReconciliationEnv extends CanonicalDatabaseEnv { SERVICE_SECRET?: string; TENANTS?: { fetch(request: Request): Promise<Response> } }
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function readOperatorReconciliation(sql: NeonSqlFunction, scope: Scope, authority: OperatorReconciliationEvidence["authority"]): Promise<OperatorReconciliationEvidence> {
  const rows = await sql`SELECT r.tenant_id AS "tenantId", w.workspace_id AS "workspaceId", r.run_id AS "runId", r.correlation_id AS "correlationId",
    r.current_stage AS stage, r.status, r.verification_state AS "verificationState", r.reconciliation_state AS "reconciliationState", r.updated_at AS "updatedAt"
    FROM spine.continuity_runs r JOIN spine.work_records w ON w.tenant_id = r.tenant_id AND w.work_id = r.work_id
    WHERE r.metadata ->> 'workspace_id' = w.workspace_id AND w.workspace_id IS NOT NULL
      AND (r.status = 'failed' OR r.verification_state = 'failed' OR r.reconciliation_state IN ('mismatch','failed'))
    ORDER BY r.updated_at DESC, r.tenant_id, r.run_id LIMIT 101`;
  const failures = rows.slice(0, 100).map(row => ({ ...row, updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt }));
  const evidence = parseOperatorReconciliation({ version: "operator-reconciliation.v1", scope, observedAt: new Date().toISOString(), authority, failures, truncated: rows.length > 100 }, scope);
  if (!evidence) throw new Error("operator_reconciliation_invalid"); return evidence;
}
export async function handleOperatorReconciliation(request: Request, env: OperatorReconciliationEnv): Promise<Response> {
  if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET) return reply({ error: "forbidden" }, 403);
  const url = new URL(request.url); if (url.pathname !== "/internal/operator/reconciliation" || url.search || request.method !== "GET") return reply({ error: "route_not_found" }, 404);
  const scope = { tenantId: request.headers.get("x-tenant-id") ?? "", workspaceId: request.headers.get("x-workspace-id") ?? "", principalId: request.headers.get("x-actor-id") ?? "" };
  const assertion = request.headers.get("x-iw-gateway-assertion");
  if (!assertion || !Object.values(scope).every(value => value.trim() && value.length <= 240)) return reply({ error: "operator_assertion_required" }, 403);
  if (!env.TENANTS || !hasCanonicalDatabase(env)) return reply({ error: "operator_reconciliation_unavailable" }, 503);
  try {
    // A shared service secret or an asserted role is insufficient. The actual
    // owner rechecks current membership and the explicit operator grant here.
    const response = await env.TENANTS.fetch(new Request("https://tenants/internal/control-console/access", { headers: { "x-iw-gateway-assertion": assertion, "x-tenant-id": scope.tenantId }, redirect: "manual", signal: AbortSignal.timeout(8000) }));
    if (!response.ok) return reply({ error: "platform_operator_required" }, [401, 403].includes(response.status) ? 403 : 503);
    const grant = parseControlEvidence(await response.json(), scope, "access");
    if (!grant || Date.now() - Date.parse(grant.observedAt) > 60_000 || Date.parse(grant.observedAt) > Date.now() + 5000 || grant.authority.expiresAt && Date.parse(grant.authority.expiresAt) <= Date.now()) return reply({ error: "operator_grant_unconfirmed" }, 403);
    return reply(await readOperatorReconciliation(await createCanonicalSql(env), scope, { role: grant.authority.role, verifiedAt: grant.observedAt }));
  } catch { return reply({ error: "operator_reconciliation_unavailable" }, 503); }
}
