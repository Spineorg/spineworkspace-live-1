import { parseContextGraphEvidence, parseWorkspaceCanonicalEntity, type ContextGraphEvidence, type WorkspaceCanonicalEntityEvidence } from "@spineworkspace/contracts";
import { createCanonicalSql, hasCanonicalDatabase, type CanonicalDatabaseEnv } from "./canonical/sql-client";
import type { NeonSqlFunction } from "./canonical/canonical-writer";
type Scope = ContextGraphEvidence["scope"];
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
/** One PostgreSQL statement reads nodes and edges from the same snapshot. */
export async function readContextGraph(sql: NeonSqlFunction, scope: Scope): Promise<ContextGraphEvidence> {
  const rows = await sql`WITH admitted AS (
    SELECT DISTINCT ON (e.canonical_id) e.canonical_id, COALESCE(NULLIF(e.name, ''), e.canonical_id) AS label,
      e.entity_type, e.version, e.source_connector, r.committed_at, r.event_id
    FROM public.spine_entities e JOIN spine.canonical_intake_events r
      ON r.entity_id = e.id AND r.tenant_id = e.tenant_id AND r.canonical_id = e.canonical_id AND r.entity_version = e.version
    JOIN spine.entities p ON p.id = r.projection_id AND p.tenant_id = r.tenant_id AND p.canonical_id = r.canonical_id
      AND p.version = r.projection_version AND p.scope ->> 'workspace_id' = r.workspace_id
    WHERE e.tenant_id = ${scope.tenantId} AND r.workspace_id = ${scope.workspaceId} AND e.valid_until IS NULL
    ORDER BY e.canonical_id, r.committed_at DESC LIMIT 101
  ), selected AS (SELECT * FROM admitted ORDER BY canonical_id LIMIT 100), relations AS (
    SELECT r.id, r.from_canonical_id, r.to_canonical_id, r.relation_type, r.created_at
    FROM public.spine_relationships r JOIN selected a ON a.canonical_id = r.from_canonical_id
      JOIN selected b ON b.canonical_id = r.to_canonical_id
    WHERE r.tenant_id = ${scope.tenantId} AND r.valid_until IS NULL ORDER BY r.created_at DESC, r.id LIMIT 201
  ) SELECT
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', canonical_id, 'label', label, 'type', entity_type, 'version', version,
      'source', source_connector, 'admittedAt', committed_at, 'evidenceRef', 'intake:' || event_id) ORDER BY canonical_id) FROM selected), '[]'::jsonb) AS nodes,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'from', from_canonical_id, 'to', to_canonical_id, 'relation', relation_type,
      'observedAt', to_char(to_timestamp(created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY created_at DESC, id)
      FROM (SELECT * FROM relations ORDER BY created_at DESC, id LIMIT 200) bounded), '[]'::jsonb) AS edges,
    ((SELECT count(*) FROM admitted) > 100 OR (SELECT count(*) FROM relations) > 200) AS truncated`;
  if (rows.length !== 1) throw new Error("context_graph_read_unconfirmed");
  const evidence = parseContextGraphEvidence({ ...rows[0], version: "context-graph.v1", scope, observedAt: new Date().toISOString() }, scope);
  if (!evidence) throw new Error("context_graph_invalid_evidence");
  return evidence;
}
/** Read one exact admitted current entity. No tenant-wide related context or memory joins. */
export async function readWorkspaceCanonicalEntity(sql: NeonSqlFunction, scope: Scope, requestedRef: string): Promise<WorkspaceCanonicalEntityEvidence | null> {
  const rows = await sql`SELECT e.canonical_id AS id, COALESCE(NULLIF(e.name, ''), e.canonical_id) AS label,
    e.entity_type AS type, e.version, e.source_connector AS source, r.committed_at AS "admittedAt", 'intake:' || r.event_id AS "evidenceRef", e.payload
    FROM public.spine_entities e JOIN spine.canonical_intake_events r ON r.entity_id = e.id
      AND r.tenant_id = e.tenant_id AND r.canonical_id = e.canonical_id AND r.entity_version = e.version
    JOIN spine.entities p ON p.id = r.projection_id AND p.tenant_id = r.tenant_id AND p.canonical_id = r.canonical_id
      AND p.version = r.projection_version AND p.scope ->> 'workspace_id' = r.workspace_id
    WHERE e.tenant_id = ${scope.tenantId} AND r.workspace_id = ${scope.workspaceId} AND e.valid_until IS NULL
      AND (e.canonical_id = ${requestedRef} OR e.source_record_id = ${requestedRef}) LIMIT 2`;
  if (rows.length !== 1) return null;
  const row = rows[0];
  if (typeof row.payload !== "string" || row.payload.length > 32_000) throw new Error("workspace_entity_payload_unavailable");
  const data: unknown = JSON.parse(row.payload);
  const evidence = parseWorkspaceCanonicalEntity({ version: "workspace-entity.v1", scope, observedAt: new Date().toISOString(), requestedRef, entity: { ...row, data } }, scope, requestedRef);
  if (!evidence) throw new Error("workspace_entity_evidence_invalid");
  return evidence;
}
export async function handleContextGraph(request: Request, env: CanonicalDatabaseEnv & { SERVICE_SECRET?: string }): Promise<Response> {
  if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET) return reply({ error: "forbidden" }, 403);
  const scope = { tenantId: request.headers.get("x-tenant-id") ?? "", workspaceId: request.headers.get("x-workspace-id") ?? "", principalId: request.headers.get("x-actor-id") ?? "" };
  if (!Object.values(scope).every(value => value.trim().length > 0 && value.length <= 240) || !["owner", "admin", "member", "manager", "analyst", "operator"].includes(request.headers.get("x-actor-role") ?? "")) return reply({ error: "forbidden" }, 403);
  const url = new URL(request.url);
  const entityRef = url.searchParams.get("entity_ref");
  if (url.pathname !== "/internal/console/context-graph" || (url.search && (!entityRef || entityRef.length > 240 || [...url.searchParams.keys()].length !== 1))) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  if (!hasCanonicalDatabase(env)) return reply({ error: "context_graph_unavailable" }, 503);
  try {
    const sql = await createCanonicalSql(env);
    if (entityRef) { const evidence = await readWorkspaceCanonicalEntity(sql, scope, entityRef); return evidence ? reply(evidence) : reply({ error: "workspace_entity_not_admitted" }, 404); }
    return reply(await readContextGraph(sql, scope));
  }
  catch { return reply({ error: "context_graph_unavailable" }, 503); }
}
