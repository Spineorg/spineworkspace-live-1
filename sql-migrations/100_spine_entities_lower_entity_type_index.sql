-- =============================================================================
-- 100_spine_entities_lower_entity_type_index.sql
-- Supports Gateway Hyperdrive reads: lower(entity_type) = ANY($types)
-- (services/gateway/src/spine-postgres.ts — tenant-scoped entity projection)
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_spine_entities_tenant_lower_type_updated
  ON spine_entities (tenant_id, lower(entity_type), updated_at DESC);
