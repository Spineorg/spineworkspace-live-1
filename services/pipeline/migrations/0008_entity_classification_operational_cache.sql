-- ============================================================================
-- Operational Cache Classification Fields
-- ============================================================================
-- D1 only. These fields carry classification already resolved in Fortress and
-- through RBAC. They do not make D1 a source of classification truth.
-- ============================================================================

ALTER TABLE operational_entity_cache ADD COLUMN app_category_id TEXT;
ALTER TABLE operational_entity_cache ADD COLUMN business_domain_id TEXT;
ALTER TABLE operational_entity_cache ADD COLUMN lifecycle_stage TEXT;
ALTER TABLE operational_projection_cache ADD COLUMN business_domain_filter TEXT;
ALTER TABLE operational_projection_cache ADD COLUMN lifecycle_stage_filter TEXT;

CREATE INDEX IF NOT EXISTS idx_operational_entity_cache_classification
  ON operational_entity_cache(tenant_id, tenant_account_id, spine_network_id, business_domain_id, lifecycle_stage);
