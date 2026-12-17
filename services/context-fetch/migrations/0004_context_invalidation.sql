-- 08.10 derived-cache invalidation log. Source tables are never written here.

CREATE TABLE IF NOT EXISTS context_invalidation_events (
  event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  workspace_id TEXT,
  cause TEXT NOT NULL CHECK (cause IN ('source', 'permission', 'work', 'approval', 'config')),
  work_id TEXT,
  entity_id TEXT,
  principal_id TEXT,
  config_sha TEXT,
  keys_json TEXT NOT NULL CHECK (json_valid(keys_json)),
  deleted_snapshot_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(deleted_snapshot_ids_json)),
  deleted_entity360_anchors_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(deleted_entity360_anchors_json)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_context_invalidation_tenant
  ON context_invalidation_events (tenant_id, created_at DESC);
