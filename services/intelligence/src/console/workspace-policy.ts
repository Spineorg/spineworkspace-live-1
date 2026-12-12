import { DEFAULT_WORKSPACE_INTELLIGENCE_POLICY, IntelligenceControlSchema, WorkspaceIntelligencePolicySchema, type IntelligenceControl, type WorkspaceIntelligencePolicy } from "@spineworkspace/contracts";
import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";
export type IntelligenceWorkspaceScope = { tenantId: string; workspaceId: string; principalId: string; role: string };
export function privateIntelligenceScope(request: Request, secret: string | undefined): IntelligenceWorkspaceScope | null {
  if (!secret || request.headers.get("x-service-secret") !== secret) return null;
  const scope = { tenantId: request.headers.get("x-tenant-id") ?? "", workspaceId: request.headers.get("x-workspace-id") ?? "", principalId: request.headers.get("x-actor-id") ?? "", role: request.headers.get("x-actor-role") ?? "" };
  return Object.values(scope).every(value => value.trim().length > 0 && value.length <= 240) && ["owner", "admin", "member", "manager", "analyst", "operator"].includes(scope.role) ? scope : null;
}
export async function readIntelligenceControl(db: D1Database | undefined, tenantId: string, workspaceId: string): Promise<IntelligenceControl> {
  if (!db || !tenantId || !workspaceId) throw new Error("workspace_intelligence_store_unavailable");
  const row = await db.prepare("SELECT revision, policy_json, updated_at, updated_by FROM workspace_intelligence_controls WHERE tenant_id = ? AND workspace_id = ?").bind(tenantId, workspaceId).first<{ revision: number; policy_json: string; updated_at: string | null; updated_by: string | null }>();
  if (!row) return { revision: 0, updatedAt: null, updatedBy: null, policy: structuredClone(DEFAULT_WORKSPACE_INTELLIGENCE_POLICY) };
  return IntelligenceControlSchema.parse({ revision: row.revision, updatedAt: row.updated_at, updatedBy: row.updated_by, policy: JSON.parse(row.policy_json) });
}
export function restrictModelRoutes(routes: readonly ModelRoute[], policy: WorkspaceIntelligencePolicy): ModelRoute[] {
  if (!policy.routing.enabled) return [];
  const allowed = new Set(policy.routing.allowedRouteIds);
  return routes.filter(route => allowed.size === 0 || allowed.has(route.route_id));
}
export async function changeIntelligenceControl(db: D1Database, scope: IntelligenceWorkspaceScope, change: { revision: number; requestKey: string; policy: WorkspaceIntelligencePolicy }): Promise<number | null> {
  const policy = WorkspaceIntelligencePolicySchema.parse(change.policy), policyJson = JSON.stringify(policy), at = new Date().toISOString();
  const results = await db.batch([
    db.prepare("INSERT INTO workspace_intelligence_controls (tenant_id, workspace_id, revision, policy_json) VALUES (?, ?, 0, ?) ON CONFLICT(tenant_id, workspace_id) DO NOTHING").bind(scope.tenantId, scope.workspaceId, JSON.stringify(DEFAULT_WORKSPACE_INTELLIGENCE_POLICY)),
    db.prepare(`INSERT INTO workspace_intelligence_changes (tenant_id, workspace_id, request_key, expected_revision, policy_json, actor_id, created_at)
      SELECT tenant_id, workspace_id, ?, revision, ?, ?, ? FROM workspace_intelligence_controls WHERE tenant_id = ? AND workspace_id = ? AND revision = ? ON CONFLICT(tenant_id, workspace_id, request_key) DO NOTHING`)
      .bind(change.requestKey, policyJson, scope.principalId, at, scope.tenantId, scope.workspaceId, change.revision),
    db.prepare(`UPDATE workspace_intelligence_controls SET revision = revision + 1, policy_json = ?, updated_at = ?, updated_by = ?, request_key = ?
      WHERE tenant_id = ? AND workspace_id = ? AND revision = ? AND EXISTS (SELECT 1 FROM workspace_intelligence_changes c WHERE c.tenant_id = workspace_intelligence_controls.tenant_id AND c.workspace_id = workspace_intelligence_controls.workspace_id AND c.request_key = ? AND c.expected_revision = ? AND c.actor_id = ? AND c.policy_json = ?)`)
      .bind(policyJson, at, scope.principalId, change.requestKey, scope.tenantId, scope.workspaceId, change.revision, change.requestKey, change.revision, scope.principalId, policyJson),
  ]);
  if (results.some(result => !result.success)) throw new Error("intelligence_control_write_failed");
  const row = await db.prepare("SELECT revision, policy_json, request_key, updated_by FROM workspace_intelligence_controls WHERE tenant_id = ? AND workspace_id = ?").bind(scope.tenantId, scope.workspaceId).first<{ revision: number; policy_json: string; request_key: string; updated_by: string }>();
  return row?.revision === change.revision + 1 && row.policy_json === policyJson && row.request_key === change.requestKey && row.updated_by === scope.principalId ? row.revision : null;
}
