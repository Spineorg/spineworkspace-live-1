export async function readOwnedWork(db: D1Database, actor: { tenantId: string; workspaceId: string; actorId: string }, id: string) {
  // The manual Work owner writes both projections. Require their scope to
  // agree, and never let a stale active anchor override a terminal Work update.
  return db.prepare(
    `SELECT e.entity_spine_id AS id, w.name AS title,
       CASE WHEN w.status = 'active' THEN COALESCE(e.lifecycle_state, 'unavailable')
            ELSE COALESCE(w.status, 'unavailable') END AS state
     FROM entity_spine e JOIN spine_entities w
       ON w.id = e.entity_spine_id AND w.tenant_id = e.tenant_id AND w.entity_type = 'work'
     WHERE e.tenant_id = ? AND e.primary_workspace_id = ? AND e.owner_user_id = ?
       AND e.entity_spine_id = ? AND e.canonical_type = 'work' AND e.deleted_at IS NULL
       AND json_extract(CASE WHEN json_valid(w.metadata) THEN w.metadata ELSE '{}' END, '$.owner_user_id') = e.owner_user_id
       AND json_extract(CASE WHEN json_valid(w.metadata) THEN w.metadata ELSE '{}' END, '$.workspaceId') = e.primary_workspace_id`
  ).bind(actor.tenantId, actor.workspaceId, actor.actorId, id).first<{ id: string; title: string; state: string }>();
}

