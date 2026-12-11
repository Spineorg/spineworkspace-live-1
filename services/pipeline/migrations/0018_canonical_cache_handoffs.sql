-- Operational cache watermark only. Canonical acceptance remains PostgreSQL-owned.
-- Existing unmarked domain rows are not retroactively certified by this migration.
CREATE TABLE IF NOT EXISTS pipeline_entity_cache_handoffs (
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  canonical_id TEXT NOT NULL,
  canonical_version INTEGER NOT NULL CHECK (canonical_version > 0),
  event_id TEXT NOT NULL CHECK (length(event_id) = 64),
  event_hash TEXT NOT NULL CHECK (length(event_hash) = 64),
  payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),
  record_updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, entity_type, record_id)
);
