import {
  personalIntakeIdentity,
  readPersonalHubSpotIntake,
  type PersonalHubSpotIntakeRow,
} from "@spineworkspace/capability";
import {
  createCanonicalSql,
  hasCanonicalDatabase,
  type CanonicalDatabaseEnv,
} from "./canonical/sql-client";
import type { NeonSqlFunction } from "./canonical/canonical-writer";
export interface PersonalIntakeReceipt {
  eventId: string;
  eventHash: string;
  canonicalId: string;
  entityVersion: number;
  projectionVersion: number;
  committedAt: string;
}
export async function readPersonalIntakeReceipt(
  sql: NeonSqlFunction,
  row: PersonalHubSpotIntakeRow
): Promise<PersonalIntakeReceipt | null> {
  if (!row.envelope_json || !row.envelope_hash || !row.intake_event_id) return null;
  const identity = await personalIntakeIdentity(
    row.envelope_json,
    { tenantId: row.tenant_id, workspaceId: row.workspace_id },
    row.trace_id
  );
  if (identity.id !== row.intake_event_id || identity.hash !== row.envelope_hash)
    throw new Error("personal_intake_identity_conflict");
  const original = JSON.parse(row.envelope_json) as {
    tenant_id?: unknown;
    source?: unknown;
    payload?: { _source_id?: unknown; _hubspot_portal_id?: unknown };
    metadata?: {
      trace_id?: unknown;
      workspace_id?: unknown;
      actor_id?: unknown;
      binding_id?: unknown;
      personal_intake?: {
        activationId?: unknown;
        workId?: unknown;
        grantId?: unknown;
        intentId?: unknown;
        intentVersion?: unknown;
        portalId?: unknown;
        companyId?: unknown;
      };
    };
  };
  const p = original.metadata?.personal_intake;
  if (
    original.tenant_id !== row.tenant_id ||
    original.source !== "hubspot" ||
    original.payload?._source_id !== row.company_id ||
    original.payload?._hubspot_portal_id !== row.portal_id ||
    original.metadata?.trace_id !== row.trace_id ||
    original.metadata.workspace_id !== row.workspace_id ||
    original.metadata.actor_id !== row.actor_id ||
    original.metadata.binding_id !== row.grant_id ||
    p?.activationId !== row.id ||
    p.workId !== row.work_id ||
    p.grantId !== row.grant_id ||
    p.intentId !== row.intent_id ||
    p.intentVersion !== row.intent_version ||
    p.portalId !== row.portal_id ||
    p.companyId !== row.company_id
  )
    throw new Error("personal_intake_identity_conflict");
  const rows =
    await sql`SELECT r.event_id,r.event_hash,r.canonical_id,r.entity_version,r.projection_version,r.committed_at
    FROM spine.canonical_intake_events r
    JOIN public.spine_entities e ON e.id=r.entity_id AND e.tenant_id=r.tenant_id AND e.canonical_id=r.canonical_id AND e.version=r.entity_version
    JOIN public.spine_timeline t ON t.id=r.timeline_id AND t.tenant_id=r.tenant_id AND t.entity_canonical_id=r.canonical_id AND t.entity_version=r.entity_version
    JOIN spine.entities p ON p.id=r.projection_id AND p.tenant_id=r.tenant_id AND p.canonical_id=r.canonical_id AND p.version=r.projection_version AND p.scope->>'workspace_id'=r.workspace_id
    WHERE r.tenant_id=${row.tenant_id} AND r.workspace_id=${row.workspace_id} AND r.event_id=${row.intake_event_id} AND r.event_hash=${row.envelope_hash}
      AND e.source_connector='hubspot' AND e.source_record_id=${row.company_id} AND lower(e.entity_type)='account' AND t.correlation_id=${row.trace_id}
    LIMIT 2`;
  if (rows.length === 0) return null;
  if (rows.length !== 1) throw new Error("personal_intake_receipt_ambiguous");
  const receipt = rows[0];
  if (receipt.committed_at instanceof Date)
    receipt.committed_at = receipt.committed_at.toISOString();
  if (
    receipt.event_id !== row.intake_event_id ||
    receipt.event_hash !== row.envelope_hash ||
    typeof receipt.canonical_id !== "string" ||
    !receipt.canonical_id ||
    !Number.isSafeInteger(receipt.entity_version) ||
    Number(receipt.entity_version) < 1 ||
    !Number.isSafeInteger(receipt.projection_version) ||
    Number(receipt.projection_version) < 1 ||
    typeof receipt.committed_at !== "string" ||
    !Number.isFinite(Date.parse(receipt.committed_at))
  )
    throw new Error("personal_intake_receipt_invalid");
  return {
    eventId: receipt.event_id,
    eventHash: receipt.event_hash,
    canonicalId: receipt.canonical_id,
    entityVersion: Number(receipt.entity_version),
    projectionVersion: Number(receipt.projection_version),
    committedAt: receipt.committed_at,
  };
}
export async function handlePersonalIntakeRead(
  request: Request,
  env: CanonicalDatabaseEnv & { SERVICE_SECRET?: string; DB?: D1Database }
): Promise<Response> {
  const reply = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
  if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET)
    return reply({ error: "forbidden" }, 403);
  const url = new URL(request.url),
    match = /^\/internal\/personal-intake\/([a-f0-9-]{36})$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  const scope = {
    tenantId: request.headers.get("x-tenant-id") ?? "",
    workspaceId: request.headers.get("x-workspace-id") ?? "",
    actorId: request.headers.get("x-actor-id") ?? "",
  };
  if (!Object.values(scope).every((value) => value.trim() && value.length <= 240))
    return reply({ error: "forbidden" }, 403);
  if (!env.DB || !hasCanonicalDatabase(env))
    return reply({ error: "personal_intake_readback_unavailable" }, 503);
  try {
    const row = await readPersonalHubSpotIntake(env.DB, scope, match[1]);
    if (!row) return reply({ error: "personal_activation_not_found" }, 404);
    const receipt = await readPersonalIntakeReceipt(await createCanonicalSql(env), row);
    if (!(await readPersonalHubSpotIntake(env.DB, scope, row.id)))
      return reply({ error: "personal_activation_not_found" }, 404);
    return reply({
      scope,
      activationId: row.id,
      grantId: row.grant_id,
      workId: row.work_id,
      receipt,
    });
  } catch {
    return reply({ error: "personal_intake_readback_unavailable" }, 503);
  }
}
