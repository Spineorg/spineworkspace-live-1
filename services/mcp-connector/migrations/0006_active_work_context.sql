-- Latest bounded Workbench focus per authenticated human.
-- This is ephemeral work context, not memory and not canonical truth.
CREATE TABLE IF NOT EXISTS active_work_context (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  context_id TEXT NOT NULL,
  role TEXT NOT NULL,
  department TEXT,
  route TEXT NOT NULL,
  view_id TEXT NOT NULL,
  context_type TEXT,
  entity_type TEXT,
  entity_id TEXT,
  work_id TEXT,
  event_type TEXT NOT NULL,
  event_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  correlation_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_active_work_context_expiry
  ON active_work_context(expires_at);
CREATE INDEX IF NOT EXISTS idx_active_work_context_entity
  ON active_work_context(tenant_id, entity_type, entity_id);
