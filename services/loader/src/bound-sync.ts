import { getConnectionDetails, toNangoIntegrationId } from "./lib/nango";
export class SyncBindingDenied extends Error {}
export async function resolveBoundSync(
  env: { EDGE_DB?: D1Database; NANGO_SECRET_KEY?: string; NANGO_BASE_URL?: string },
  scope: { tenantId: string; workspaceId: string; provider: string; connectionId: string }
) {
  if (!scope.workspaceId || scope.connectionId !== `nango:${scope.provider}:${scope.tenantId}`)
    throw new SyncBindingDenied("sync_binding_denied");
  if (!env.EDGE_DB || !env.NANGO_SECRET_KEY) throw new Error("sync_binding_unavailable");
  const row = await env.EDGE_DB.prepare(
    `SELECT COALESCE(last_checked_at, updated_at) AS binding_revision,
      EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(granted_scopes)
                   THEN granted_scopes ELSE '[]' END)
              WHERE typeof(key) = 'integer' AND value = 'crm.objects.companies.read') AS company_read
    FROM tenant_connections WHERE id = ? AND tenant_id = ?
    AND workspace_id = ? AND provider = ? AND connector_id = ? AND connection_type = 'oauth2'
    AND authorization_status = 'active' AND status IN ('healthy','connected','active','authorized')`
  )
    .bind(scope.connectionId, scope.tenantId, scope.workspaceId, scope.provider, scope.provider)
    .first<{ company_read: number; binding_revision: string }>();
  if (!row) throw new SyncBindingDenied("sync_binding_denied");
  const details = await getConnectionDetails(
    { NANGO_SECRET_KEY: env.NANGO_SECRET_KEY, NANGO_BASE_URL: env.NANGO_BASE_URL },
    toNangoIntegrationId(scope.provider),
    scope.tenantId
  );
  if (
    details.connection_id !== scope.tenantId ||
    details.provider_config_key !== toNangoIntegrationId(scope.provider) ||
    !details.credentials?.access_token ||
    details.tags?.spine_connection_mode === "personal"
  )
    throw new SyncBindingDenied("sync_credential_binding_mismatch");
  const scopes = details.credentials.raw?.scopes ?? details.credentials.scopes ?? details.granted_scopes;
  const workspaceHydration = scope.provider === "hubspot" && row.company_read === 1 &&
    Array.isArray(scopes) && scopes.includes("crm.objects.companies.read") &&
    Number.isFinite(Date.parse(row.binding_revision))
      ? {
          workspaceId: scope.workspaceId,
          bindingId: scope.connectionId,
          bindingRevision: row.binding_revision,
        }
      : undefined;

  return {
    accessToken: details.credentials.access_token,
    metadata: details.metadata || {},
    ...(workspaceHydration ? { workspaceHydration } : {}),
  };
}
