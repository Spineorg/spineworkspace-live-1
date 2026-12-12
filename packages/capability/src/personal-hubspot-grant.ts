import type { D1Like } from "./d1-stores";

export const PERSONAL_HUBSPOT_UPDATE_TOOL = "hubspot.account.update@2";

/** Portal is part of source identity because a company ID is local to its HubSpot account. */
export function personalHubSpotCompanySourceKey(portalId: string, companyId: string): string {
  return `hubspot:${portalId}:${companyId}`;
}

export function hubSpotCompanyCacheId(tenantId: string, sourceKey: string): string {
  return `hubspot:account:${encodeURIComponent(tenantId)}:${encodeURIComponent(sourceKey)}`;
}

export interface PersonalHubSpotGrant {
  id: string;
  intent_id: string;
  intent_version: number;
  portal_id: string;
  company_id: string;
  allow_update: number;
}

export interface PersonalHubSpotScope {
  actorId: string;
  tenantId: string;
  workspaceId: string;
}

export function loadPersonalHubSpotGrant(
  db: D1Like,
  scope: PersonalHubSpotScope,
  id: string,
  environment?: string
): Promise<PersonalHubSpotGrant | null> {
  return db.prepare(
    `SELECT g.id, g.intent_id, g.intent_version, g.portal_id, g.company_id, g.allow_update
     FROM personal_hubspot_company_grants g
     JOIN managed_connection_intents i ON i.id = g.intent_id AND i.version = g.intent_version
     JOIN tenant_connections c ON c.id = g.id AND c.tenant_id = i.tenant_id
       AND c.workspace_id = i.workspace_id AND c.owner_actor_id = i.owner_actor_id
       AND c.provider = 'hubspot' AND c.connection_type = 'hubspot'
       AND c.authorization_status = 'active' AND c.status = 'healthy'
     WHERE g.id = ? AND g.revoked_at IS NULL AND i.enabled = 1 AND i.provider_key = 'hubspot'
       AND i.configuration_version = 'hubspot-nango-personal-v1'
       AND i.tenant_id = ? AND i.workspace_id = ? AND i.owner_actor_id = ?
       AND (? IS NULL OR i.environment = ?)`
  ).bind(id, scope.tenantId, scope.workspaceId, scope.actorId, environment ?? null, environment ?? null).first<PersonalHubSpotGrant>();
}
