/**
 * GET /api/v1/continuity — continuity status for the verified principal.
 *
 * The continuity service exposes only sub-resources (/v1/continuity/sessions,
 * /assemble, /events …); the bare collection path was forwarded and 404'd.
 * The Gateway answers it from the One Access continuity anchor
 * (active_work_context, the same row /api/v1/entry resumes from) and links
 * the real sub-resources. Tenant and principal come from the verified session.
 */
export interface ContinuityStatusActor {
  tenantId: string;
  principalId: string;
}

export async function handleContinuityStatus(
  db: D1Database | undefined,
  actor: ContinuityStatusActor,
  now: Date = new Date()
): Promise<Response> {
  let activeWork: Record<string, string | null> | null = null;
  let anchorAvailable = Boolean(db);
  if (db) {
    try {
      const row = await db
        .prepare(
          `SELECT work_id, entity_id, entity_type, route, view_id, event_type, occurred_at, expires_at
             FROM active_work_context
            WHERE tenant_id = ? AND user_id = ? AND expires_at > ? LIMIT 1`
        )
        .bind(actor.tenantId, actor.principalId, now.toISOString())
        .first<Record<string, string | null>>();
      activeWork = row
        ? {
            work_id: row.work_id ?? null,
            entity_id: row.entity_id ?? null,
            entity_type: row.entity_type ?? null,
            route: row.route ?? null,
            view_id: row.view_id ?? null,
            last_event: row.event_type ?? null,
            occurred_at: row.occurred_at ?? null,
            expires_at: row.expires_at ?? null,
          }
        : null;
    } catch {
      anchorAvailable = false;
    }
  }
  return new Response(
    JSON.stringify({
      contract: "continuity-status.v1",
      tenant_id: actor.tenantId,
      state: !anchorAvailable ? "unavailable" : activeWork ? "active" : "none",
      active_work: activeWork,
      links: {
        sessions: "/api/v1/continuity/sessions",
        assemble: "/api/v1/continuity/assemble",
        runs: "/api/v1/spine/continuity-runs",
        entry: "/api/v1/entry",
      },
    }),
    {
      status: anchorAvailable ? 200 : 503,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    }
  );
}
