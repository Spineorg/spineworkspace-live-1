import { PERSONAL_HUBSPOT_UPDATE_TOOL, type ActorContext, type D1Like } from "@spineworkspace/capability";

const PAGE_SIZE = 50;
const GRANT_ID = /^[a-f0-9-]{36}$/;
const PLAN_ID = /^xpl_[\w-]{1,150}$/;

interface ApprovalRow {
  toolCapabilityId: string;
  capabilityId: string;
  planId: string;
  risk: string;
  issuedAt: string;
  expiresAt: string;
  grantId: string | null;
  workId: string | null;
}

export async function readWorkspaceApprovalQueue(db: D1Like, actor: ActorContext) {
  const { results } = await db.prepare(
    `SELECT p.tool_capability_id AS toolCapabilityId, p.capability_id AS capabilityId,
            p.id AS planId, p.risk_class AS risk, d.issued_at AS issuedAt, d.expires_at AS expiresAt,
            CASE WHEN p.actor_id = ? AND p.tool_capability_id = ? THEN p.connection_id END AS grantId,
            CASE WHEN p.actor_id = ? AND p.tool_capability_id = ? AND json_valid(p.plan_json)
                 THEN json_extract(p.plan_json, '$.workId') END AS workId
     FROM governance_decisions d
     JOIN execution_plans p ON p.id = d.execution_plan_id AND p.tenant_id = d.tenant_id
       AND p.workspace_id = d.workspace_id AND p.actor_id = d.actor_id AND p.plan_hash = d.plan_hash
     WHERE d.tenant_id = ? AND d.workspace_id = ? AND d.decision = 'approval_required'
       AND julianday(d.issued_at) <= julianday('now') AND julianday(d.expires_at) > julianday('now')
       AND NOT EXISTS (SELECT 1 FROM execution_idempotency i
         WHERE i.tenant_id = p.tenant_id AND i.idempotency_key = p.idempotency_key)
       AND NOT EXISTS (SELECT 1 FROM governance_human_decisions h
         WHERE h.tenant_id = p.tenant_id AND h.execution_plan_id = p.id AND h.decision = 'reject')
       AND NOT EXISTS (SELECT 1 FROM execution_reconciliations r
         WHERE r.tenant_id = p.tenant_id AND r.workspace_id = p.workspace_id AND r.execution_plan_id = p.id)
     ORDER BY d.issued_at DESC, d.id DESC
     LIMIT ?`,
  ).bind(actor.actorId, PERSONAL_HUBSPOT_UPDATE_TOOL, actor.actorId, PERSONAL_HUBSPOT_UPDATE_TOOL,
    actor.tenantId, actor.workspaceId, PAGE_SIZE + 1).all<ApprovalRow>();
  if (!Array.isArray(results)) throw new Error("approval_query_unavailable");

  const approvals = results.slice(0, PAGE_SIZE).map((row) => {
    const { issuedAt, expiresAt } = row;
    if (row.toolCapabilityId === PERSONAL_HUBSPOT_UPDATE_TOOL) {
      const { grantId, planId, workId } = row;
      const work = typeof grantId === "string" && GRANT_ID.test(grantId) && PLAN_ID.test(planId) &&
        typeof workId === "string" && workId.trim() && workId.length <= 240
        ? { grantId, planId, workId } : undefined;
      return { kind: "personal_hubspot", issuedAt, expiresAt, ...(work ? { work } : {}) };
    }
    return { kind: "workspace", issuedAt, expiresAt, capabilityId: row.capabilityId, planId: row.planId, risk: row.risk };
  });
  return { scope: { tenantId: actor.tenantId, workspaceId: actor.workspaceId }, approvals, truncated: results.length > PAGE_SIZE };
}
