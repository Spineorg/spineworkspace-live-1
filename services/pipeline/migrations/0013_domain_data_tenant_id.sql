-- Migration: 0013_domain_data_tenant_id.sql
-- Description: The typed entity-cache writer (writeToEntityCache) binds tenant_id
--   as a base column on every domain partition (decide/build/grow/run/cross/governance_data),
--   but 0003_entity_spine.sql omitted it — schema drift between writer and DDL
--   (conformance finding, Phase D runtime verification). Additive repair.
-- Created: 2026-09-13

ALTER TABLE decide_data ADD COLUMN tenant_id TEXT;
ALTER TABLE build_data ADD COLUMN tenant_id TEXT;
ALTER TABLE grow_data ADD COLUMN tenant_id TEXT;
ALTER TABLE run_data ADD COLUMN tenant_id TEXT;
ALTER TABLE cross_data ADD COLUMN tenant_id TEXT;
ALTER TABLE governance_data ADD COLUMN tenant_id TEXT;

CREATE INDEX IF NOT EXISTS idx_grow_data_tenant ON grow_data(tenant_id, type);
CREATE INDEX IF NOT EXISTS idx_decide_data_tenant ON decide_data(tenant_id, type);
CREATE INDEX IF NOT EXISTS idx_build_data_tenant ON build_data(tenant_id, type);
CREATE INDEX IF NOT EXISTS idx_run_data_tenant ON run_data(tenant_id, type);
CREATE INDEX IF NOT EXISTS idx_cross_data_tenant ON cross_data(tenant_id, type);
