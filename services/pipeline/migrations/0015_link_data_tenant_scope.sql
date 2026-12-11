Enakku vilikku-- 0015: Tenant scope and verification on link_data
--
-- link_data carried no tenant_id — relationship rows could not be scoped,
-- and the /api/v1/pipeline/links routes had no tenant guard. Per the
-- CanonicalEntityLink contract, every relationship record must carry tenant
-- scope or live in a tenant-isolated partition. This migration adds tenant
-- scope plus the verification fields the contract requires.
--
-- Existing rows are backfilled tenant_id = '' (unknown) — they remain
-- usable as candidate hints only and are never returned by tenant-scoped
-- reads, which require an exact tenant match.

ALTER TABLE link_data ADD COLUMN tenant_id TEXT NOT NULL DEFAULT '';
ALTER TABLE link_data ADD COLUMN source TEXT NOT NULL DEFAULT 'normalized';
ALTER TABLE link_data ADD COLUMN confidence REAL NOT NULL DEFAULT 0.5;
ALTER TABLE link_data ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE link_data ADD COLUMN observed_at TEXT;
ALTER TABLE link_data ADD COLUMN valid_from TEXT;
ALTER TABLE link_data ADD COLUMN valid_to TEXT;

CREATE INDEX IF NOT EXISTS idx_link_tenant ON link_data(tenant_id);
CREATE INDEX IF NOT EXISTS idx_link_tenant_source ON link_data(tenant_id, source_id);
CREATE INDEX IF NOT EXISTS idx_link_tenant_target ON link_data(tenant_id, target_id);
