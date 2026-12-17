-- Migration: 0010_tenant_spine_config_align_v1
-- Align live D1 tenant_spine_config with 0002 columns that CREATE TABLE IF NOT EXISTS
-- cannot add when an older table already exists (UAT Gate 5 B1/B3).
--
-- Live test D1 a57dcbee (spineworkspace-spine-test) EXPLAIN (2026-10-05):
--   provision INSERT failed: no column named schema_version
--   getWorkspaceProfile SELECT failed: no such column: connected_connectors
-- domains/industry already present on that DB; do not re-add them here.
--
-- Safe only when these columns are absent. If a column already exists, D1 will
-- error with "duplicate column name" — skip that statement (see ops doc).

ALTER TABLE tenant_spine_config ADD COLUMN schema_version TEXT DEFAULT 'v1';
ALTER TABLE tenant_spine_config ADD COLUMN allowed_entity_types TEXT DEFAULT '[]';
ALTER TABLE tenant_spine_config ADD COLUMN connector_configs TEXT DEFAULT '{}';
ALTER TABLE tenant_spine_config ADD COLUMN connected_connectors TEXT DEFAULT '[]';
ALTER TABLE tenant_spine_config ADD COLUMN subscription_tier TEXT DEFAULT 'free';
ALTER TABLE tenant_spine_config ADD COLUMN depth_matrix_snapshot TEXT;
