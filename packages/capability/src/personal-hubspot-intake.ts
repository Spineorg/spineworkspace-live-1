import type { D1Like } from "./d1-stores";
import type { PersonalHubSpotScope } from "./personal-hubspot-grant";
export interface PersonalHubSpotIntakeRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  actor_id: string;
  grant_id: string;
  intent_id: string;
  intent_version: number;
  portal_id: string;
  company_id: string;
  work_id: string;
  trace_id: string;
  state: string;
  claim_id: string | null;
  lease_until: string | null;
  envelope_json: string | null;
  envelope_hash: string | null;
  intake_event_id: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}
/** Alias is a source constant. Current grant, membership and exact owned Work are never caller assertions. */
export function personalIntakeAuthoritySql(alias: string, activeWork = true): string {
  return `EXISTS(SELECT 1 FROM personal_hubspot_company_grants g
  JOIN managed_connection_intents i ON i.id=g.intent_id AND i.version=g.intent_version
  JOIN tenant_connections c ON c.id=g.id AND c.tenant_id=i.tenant_id AND c.workspace_id=i.workspace_id AND c.owner_actor_id=i.owner_actor_id
  JOIN tenants t ON t.id=i.tenant_id JOIN workspaces w ON w.id=i.workspace_id AND w.tenant_id=t.id
  JOIN tenant_users m ON m.tenant_id=t.id
  JOIN entity_spine e ON e.tenant_id=t.id AND e.primary_workspace_id=w.id AND e.owner_user_id=i.owner_actor_id
  JOIN spine_entities work ON work.id=e.entity_spine_id AND work.tenant_id=e.tenant_id AND work.entity_type='work'
  WHERE g.id=${alias}.grant_id AND g.revoked_at IS NULL AND g.intent_id=${alias}.intent_id AND g.intent_version=${alias}.intent_version
  AND g.portal_id=${alias}.portal_id AND g.company_id=${alias}.company_id
  AND i.tenant_id=${alias}.tenant_id AND i.workspace_id=${alias}.workspace_id AND i.owner_actor_id=${alias}.actor_id
  AND i.enabled=1 AND i.provider_key='hubspot' AND i.configuration_version='hubspot-nango-personal-v1'
  AND c.provider='hubspot' AND c.connection_type='hubspot' AND c.authorization_status='active' AND c.status='healthy'
  AND lower(trim(t.status))='active' AND lower(trim(m.status))='active' AND lower(trim(m.role)) IN ('owner','admin','member','integrator')
  AND (m.principal_id=${alias}.actor_id OR (m.id=${alias}.actor_id AND COALESCE(m.principal_id,'')=''))
  AND e.entity_spine_id=${alias}.work_id AND e.canonical_type='work' AND e.deleted_at IS NULL
  AND json_extract(CASE WHEN json_valid(work.metadata) THEN work.metadata ELSE '{}' END,'$.owner_user_id')=${alias}.actor_id
  AND json_extract(CASE WHEN json_valid(work.metadata) THEN work.metadata ELSE '{}' END,'$.workspaceId')=${alias}.workspace_id
  ${activeWork ? "AND work.status='active' AND e.lifecycle_state='active'" : ""})`;
}
export function readPersonalHubSpotIntake(
  db: D1Like,
  scope: PersonalHubSpotScope,
  id: string,
  activeWork = false
): Promise<PersonalHubSpotIntakeRow | null> {
  return db
    .prepare(
      `SELECT a.* FROM personal_hubspot_activations a WHERE a.id=? AND a.tenant_id=? AND a.workspace_id=? AND a.actor_id=? AND ${personalIntakeAuthoritySql("a", activeWork)}`
    )
    .bind(id, scope.tenantId, scope.workspaceId, scope.actorId)
    .first<PersonalHubSpotIntakeRow>();
}
export async function personalIntakeIdentity(
  envelope: string,
  scope: { tenantId: string; workspaceId: string },
  traceId: string
) {
  const digest = async (value: string) =>
    Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
      (byte) => byte.toString(16).padStart(2, "0")
    ).join("");
  const hash = await digest(envelope);
  return {
    hash,
    id: await digest(JSON.stringify([scope.tenantId, scope.workspaceId, traceId, hash])),
  };
}
