import {
  parseContextAssemblyTrace,
  type ContextAssemblyDashboard,
  type ContextAssemblyTrace,
  type ContextInvalidationTrace,
} from "@spineworkspace/context-contracts";

const TRACE_LIMIT = 50;

export async function recordContextAssemblyTrace(
  db: D1Database,
  trace: ContextAssemblyTrace
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO context_fetch_runs (
         fetch_run_id, tenant_id, principal_id, context_id, source_view_id, target_view_id,
         request_payload_json, resolved_plan_json, result_summary_json, status, error_json,
         started_at, completed_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, NULL, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
    )
    .bind(
      trace.fetchRunId,
      trace.tenantId,
      trace.principalId,
      null,
      "context-assembly",
      "{}",
      "{}",
      JSON.stringify(trace),
      trace.status,
      trace.authFailure || trace.missReason
        ? JSON.stringify({
            ...(trace.authFailure ? { authFailure: trace.authFailure } : {}),
            ...(trace.missReason ? { missReason: trace.missReason } : {}),
          })
        : null,
      trace.startedAt,
      trace.completedAt
    )
    .run();
}

export async function loadContextAssemblyDashboard(
  db: D1Database,
  tenantId: string
): Promise<ContextAssemblyDashboard> {
  const runs = await db
    .prepare(
      `SELECT result_summary_json
         FROM context_fetch_runs
        WHERE tenant_id = ?1
        ORDER BY started_at DESC
        LIMIT ${TRACE_LIMIT}`
    )
    .bind(tenantId)
    .all<{ result_summary_json: string }>();

  const traces: ContextAssemblyTrace[] = [];
  for (const row of runs.results ?? []) {
    try {
      const parsed = parseContextAssemblyTrace(JSON.parse(row.result_summary_json) as unknown);
      if (parsed && parsed.tenantId === tenantId) traces.push(parsed);
    } catch {
      /* skip malformed stored traces */
    }
  }

  const events = await db
    .prepare(
      `SELECT event_id, tenant_id, cause, work_id, entity_id, created_at
         FROM context_invalidation_events
        WHERE tenant_id = ?1
        ORDER BY created_at DESC
        LIMIT ${TRACE_LIMIT}`
    )
    .bind(tenantId)
    .all<{
      event_id: string;
      tenant_id: string;
      cause: string;
      work_id: string | null;
      entity_id: string | null;
      created_at: string;
    }>();

  const invalidations: ContextInvalidationTrace[] = (events.results ?? []).map((row) => ({
    eventId: row.event_id,
    tenantId: row.tenant_id,
    cause: row.cause,
    ...(row.work_id ? { workId: row.work_id } : {}),
    ...(row.entity_id ? { entityId: row.entity_id } : {}),
    createdAt: row.created_at,
  }));

  return { tenantId, traces, invalidations };
}
