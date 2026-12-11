-- ============================================================================
-- Tenant-scoped Operational Spine Cache
-- ============================================================================
-- D1 only. This migration creates rebuildable operational records aligned to
-- the Fortress tenant account / Spine Network scope. It owns no canonical truth.
-- ============================================================================

CREATE TABLE IF NOT EXISTS operational_entity_cache (
  tenant_id TEXT NOT NULL,
  tenant_account_id TEXT NOT NULL,
  spine_network_id TEXT NOT NULL,
  workspace_id TEXT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  canonical_version INTEGER NOT NULL,
  payload TEXT NOT NULL,
  source_outbox_event_id TEXT NOT NULL,
  freshness_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, tenant_account_id, spine_network_id, entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_operational_entity_cache_expiry
  ON operational_entity_cache(expires_at);
CREATE INDEX IF NOT EXISTS idx_operational_entity_cache_workspace
  ON operational_entity_cache(tenant_id, tenant_account_id, spine_network_id, workspace_id, entity_type);

CREATE TABLE IF NOT EXISTS operational_projection_cache (
  cache_key TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  tenant_account_id TEXT NOT NULL,
  spine_network_id TEXT NOT NULL,
  workspace_id TEXT,
  user_id TEXT NOT NULL,
  projection_id TEXT NOT NULL,
  context_hash TEXT NOT NULL,
  canonical_watermark TEXT NOT NULL,
  payload TEXT NOT NULL,
  freshness_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_operational_projection_cache_scope
  ON operational_projection_cache(tenant_id, tenant_account_id, spine_network_id, user_id, projection_id);
CREATE INDEX IF NOT EXISTS idx_operational_projection_cache_expiry
  ON operational_projection_cache(expires_at);

CREATE TABLE IF NOT EXISTS operational_promotion_staging (
  promotion_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  tenant_account_id TEXT NOT NULL,
  spine_network_id TEXT NOT NULL,
  source_flow TEXT NOT NULL CHECK (source_flow IN ('A', 'B', 'C', 'D')),
  origin_type TEXT NOT NULL,
  origin_id TEXT,
  target_entity_type TEXT NOT NULL,
  target_entity_id TEXT,
  candidate_payload TEXT NOT NULL,
  candidate_hash TEXT,
  evidence_ref TEXT,
  connector_binding_id TEXT,
  spine_connection_id TEXT,
  trace_id TEXT,
  correlation_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('staged', 'queued', 'expired', 'discarded')) DEFAULT 'staged',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_operational_promotion_staging_scope
  ON operational_promotion_staging(tenant_id, tenant_account_id, spine_network_id, state, created_at);
CREATE INDEX IF NOT EXISTS idx_operational_promotion_staging_expiry
  ON operational_promotion_staging(expires_at);

CREATE TABLE IF NOT EXISTS operational_sync_receipts (
  outbox_event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  tenant_account_id TEXT NOT NULL,
  spine_network_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  canonical_version INTEGER,
  state TEXT NOT NULL CHECK (state IN ('applied', 'invalidated', 'failed')),
  failure_reason TEXT,
  applied_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_operational_sync_receipts_scope
  ON operational_sync_receipts(tenant_id, tenant_account_id, spine_network_id, applied_at);

CREATE TABLE IF NOT EXISTS operational_flow_log (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  tenant_account_id TEXT NOT NULL,
  spine_network_id TEXT NOT NULL,
  source_flow TEXT NOT NULL CHECK (source_flow IN ('A', 'B', 'C', 'D')),
  phase TEXT NOT NULL,
  event_type TEXT NOT NULL,
  subject_type TEXT,
  subject_id TEXT,
  connector_binding_id TEXT,
  spine_connection_id TEXT,
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  trace_id TEXT,
  correlation_id TEXT,
  payload_ref TEXT,
  occurred_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_operational_flow_log_scope
  ON operational_flow_log(tenant_id, tenant_account_id, spine_network_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_operational_flow_log_expiry
  ON operational_flow_log(expires_at);

-- A scheduled Pipeline maintenance task deletes expired operational rows.
-- Deletion is safe because the durable source is the canonical Fortress record
-- and its linked R2 evidence, not this D1 cache.
