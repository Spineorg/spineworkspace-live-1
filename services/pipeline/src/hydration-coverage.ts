import type { PipelineQueueMessage } from "@spineworkspace/types";
import type { CanonicalCacheProof } from "./canonical-cache-handoff";

const FRESHNESS_SECONDS = 86_400;

type Provenance = NonNullable<PipelineQueueMessage["metadata"]["workspace_hydration"]>;

async function contextHash(data: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function prepareWorkspaceHydrationEvidence(
  db: D1Database,
  scope: Provenance,
  record: {
    tenantId: string;
    id: string;
    sourceId: string;
    observedAt: string;
    updatedAt: string;
    data: string;
  },
  canonical?: CanonicalCacheProof,
): Promise<D1PreparedStatement | null> {
  if (scope.bindingId !== `nango:hubspot:${record.tenantId}` || !scope.workspaceId ||
      !/^[1-9][0-9]{0,19}$/.test(record.sourceId) ||
      !Number.isFinite(Date.parse(scope.bindingRevision)) ||
      !Number.isFinite(Date.parse(record.observedAt)) ||
      Date.parse(record.observedAt) < Date.parse(scope.bindingRevision)) return null;

  // Follow the account row that actually commits, including on a late retry.
  // The retry carries its original observation time.
  return db.prepare(
    `INSERT INTO workspace_hydration_evidence
       (tenant_id, workspace_id, binding_id, binding_revision, record_id, source_id,
        observed_at, record_updated_at, context_hash)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM grow_data
        WHERE tenant_id = ? AND id = ? AND source_id = ?
          AND source_tool = 'hubspot' AND type = 'account'
          AND updated_at = ? AND data = ?)
        ${canonical ? `AND EXISTS (SELECT 1 FROM pipeline_entity_cache_handoffs
          WHERE tenant_id = ? AND entity_type = 'account' AND record_id = ?
            AND canonical_id = ? AND canonical_version = ? AND event_id = ? AND event_hash = ?)` : ""}
     ON CONFLICT(tenant_id, workspace_id, binding_id, record_id) DO UPDATE SET
       binding_revision = excluded.binding_revision,
       observed_at = excluded.observed_at,
       record_updated_at = excluded.record_updated_at,
       context_hash = excluded.context_hash`,
  ).bind(
    record.tenantId, scope.workspaceId, scope.bindingId, scope.bindingRevision, record.id,
    record.sourceId, record.observedAt, record.updatedAt, await contextHash(record.data),
    record.tenantId, record.id, record.sourceId, record.updatedAt, record.data,
    ...(canonical ? [record.tenantId, record.id, canonical.canonicalId, canonical.version, canonical.eventId, canonical.eventHash] : []),
  );
}

export async function handleHydrationCoverage(
  request: Request,
  db: D1Database | undefined,
  secret: string | undefined,
): Promise<Response> {
  if (!secret || request.headers.get("x-service-secret") !== secret) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }
  if (request.method !== "GET") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  const params = new URL(request.url).searchParams;
  const tenantId = params.get("tenantId");
  const workspaceId = params.get("workspaceId");
  const bindingId = params.get("bindingId");
  const notBefore = Date.parse(params.get("notBefore") ?? "");
  if (!tenantId || !workspaceId || bindingId !== `nango:hubspot:${tenantId}` || !Number.isFinite(notBefore)) {
    return Response.json({ error: "invalid_hydration_scope" }, { status: 400 });
  }
  if (!db) return Response.json({ error: "hydration_store_unavailable" }, { status: 503 });

  try {
    // Read the current binding and the persisted account in one statement.
    // A receipt cannot establish coverage after either has been replaced.
    const row = await db.prepare(
      `SELECT evidence.observed_at, evidence.context_hash, account.data
         FROM workspace_hydration_evidence evidence
         JOIN tenant_connections binding
           ON binding.id = evidence.binding_id
          AND binding.tenant_id = evidence.tenant_id
          AND binding.workspace_id = evidence.workspace_id
          AND COALESCE(binding.last_checked_at, binding.updated_at) = evidence.binding_revision
         JOIN grow_data account
           ON account.id = evidence.record_id AND account.tenant_id = evidence.tenant_id
          AND account.source_id = evidence.source_id AND account.updated_at = evidence.record_updated_at
          AND account.type = 'account' AND account.source_tool = 'hubspot'
        WHERE evidence.tenant_id = ? AND evidence.workspace_id = ? AND evidence.binding_id = ?
          AND evidence.observed_at >= ? AND evidence.observed_at <= ?
          AND binding.provider = 'hubspot' AND binding.connector_id = 'hubspot'
          AND binding.connection_type = 'oauth2' AND binding.authorization_status = 'active'
          AND binding.status IN ('healthy', 'connected', 'active', 'authorized')
          AND EXISTS (
            SELECT 1 FROM json_each(CASE WHEN json_valid(binding.granted_scopes)
                                        THEN binding.granted_scopes ELSE '[]' END)
             WHERE typeof(key) = 'integer' AND value = 'crm.objects.companies.read'
          )
        ORDER BY evidence.observed_at DESC, evidence.record_id
        LIMIT 1`,
    ).bind(tenantId, workspaceId, bindingId, new Date(notBefore).toISOString(), new Date().toISOString())
      .first<{ observed_at: string; context_hash: string; data: string }>();
    const evidence = row && await contextHash(row.data) === row.context_hash
      ? {
          freshnessAt: row.observed_at,
          contextHash: row.context_hash,
          expiresAt: new Date(Date.parse(row.observed_at) + FRESHNESS_SECONDS * 1000).toISOString(),
        }
      : null;
    return Response.json({
      tenantId, workspaceId, bindingId, domain: "account",
      freshnessWindowSeconds: FRESHNESS_SECONDS, evidence,
    }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "hydration_store_unavailable" }, { status: 503 });
  }
}
