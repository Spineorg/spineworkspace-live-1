import { DATA_QUALITY_VERSION, parseDataQualityEvidence, type DataQualityEvidence } from "@spineworkspace/contracts";
import { createCanonicalSql, hasCanonicalDatabase, type CanonicalDatabaseEnv } from "./canonical/sql-client";
import type { NeonSqlFunction } from "./canonical/canonical-writer";
type Scope = DataQualityEvidence["scope"];
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
/**
 * One PostgreSQL statement reads every count from the same snapshot, scoped to the exact tenant and
 * workspace. An admission requires the canonical intake receipt for the same entity version; a
 * retired version stays counted as retired, never as current.
 */
export async function readDataQuality(sql: NeonSqlFunction, scope: Scope): Promise<DataQualityEvidence> {
  const rows = await sql`WITH admitted AS (
    SELECT e.canonical_id, e.version, e.valid_until
    FROM public.spine_entities e JOIN spine.canonical_intake_events r
      ON r.entity_id = e.id AND r.tenant_id = e.tenant_id AND r.canonical_id = e.canonical_id AND r.entity_version = e.version
    WHERE e.tenant_id = ${scope.tenantId} AND r.workspace_id = ${scope.workspaceId}
  ), current_entities AS (SELECT canonical_id, version FROM admitted WHERE valid_until IS NULL),
  retired_entities AS (SELECT DISTINCT canonical_id FROM admitted WHERE valid_until IS NOT NULL),
  intake AS (
    SELECT count(*)::int AS events,
      to_char(max(committed_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS latest
    FROM spine.canonical_intake_events WHERE tenant_id = ${scope.tenantId} AND workspace_id = ${scope.workspaceId}
  ), related AS (
    SELECT from_canonical_id AS canonical_id FROM public.spine_relationships WHERE tenant_id = ${scope.tenantId} AND valid_until IS NULL
    UNION SELECT to_canonical_id FROM public.spine_relationships WHERE tenant_id = ${scope.tenantId} AND valid_until IS NULL
  ) SELECT
    (SELECT count(*)::int FROM current_entities) AS "currentEntities",
    (SELECT count(*)::int FROM retired_entities) AS "retiredEntities",
    (SELECT events FROM intake) AS "intakeEvents",
    (SELECT count(*)::int FROM current_entities WHERE version > 1) AS "evolvedEntities",
    (SELECT count(*)::int FROM current_entities c WHERE NOT EXISTS (SELECT 1 FROM related x WHERE x.canonical_id = c.canonical_id)) AS "entitiesWithoutRelationships",
    (SELECT latest FROM intake) AS "latestIntakeAt"`;
  if (rows.length !== 1) throw new Error("data_quality_read_unconfirmed");
  const row = rows[0] as Record<string, unknown>;
  const evidence = parseDataQualityEvidence({
    version: DATA_QUALITY_VERSION,
    scope,
    observedAt: new Date().toISOString(),
    totals: {
      currentEntities: row.currentEntities,
      retiredEntities: row.retiredEntities,
      intakeEvents: row.intakeEvents,
      evolvedEntities: row.evolvedEntities,
      entitiesWithoutRelationships: row.entitiesWithoutRelationships,
    },
    latestIntakeAt: row.latestIntakeAt ?? null,
  }, scope);
  if (!evidence) throw new Error("data_quality_invalid_evidence");
  return evidence;
}
export async function handleDataQuality(request: Request, env: CanonicalDatabaseEnv & { SERVICE_SECRET?: string }): Promise<Response> {
  if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET) return reply({ error: "forbidden" }, 403);
  const scope = {
    tenantId: request.headers.get("x-tenant-id") ?? "",
    workspaceId: request.headers.get("x-workspace-id") ?? "",
    principalId: request.headers.get("x-actor-id") ?? "",
  };
  if (!Object.values(scope).every((value) => value.trim().length > 0 && value.length <= 240) || !["owner", "admin", "member", "manager", "analyst", "operator"].includes(request.headers.get("x-actor-role") ?? "")) return reply({ error: "forbidden" }, 403);
  const url = new URL(request.url);
  if (url.pathname !== "/internal/console/data-quality" || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  if (!hasCanonicalDatabase(env)) return reply({ error: "data_quality_unavailable" }, 503);
  try {
    const sql = await createCanonicalSql(env);
    return reply(await readDataQuality(sql, scope));
  } catch { return reply({ error: "data_quality_unavailable" }, 503); }
}
