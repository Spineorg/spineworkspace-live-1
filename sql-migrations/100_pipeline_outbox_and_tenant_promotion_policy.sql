-- ─── 100 · promotion outbox + tenant promotion policy (D1 / spine-cache) ───
--
-- Two reconciles for the memory-promotion path (register G-39 / G-43):
--
-- 1. tenant_spine_config gains the columns the Memory Promotion Engine reads
--    (services/pipeline/src/memory-promoter.ts loadPromotionSchema). Without
--    them every tenant silently resolved to DEFAULT_SCHEMA — per-tenant
--    promotion policy was inexpressible and the fallback was invisible.
--
-- 2. pipeline_outbox_events persists `spine.written` promotion intent so a
--    crash or queue rejection after the canonical commit can no longer
--    silently lose the event. Status lifecycle:
--      pending  — D1 entity write committed, canonical write unconfirmed
--      ready    — canonical write confirmed (or D1-only env); sendable
--      sent     — delivered to the promotion queue
--      orphaned — pending past the confirm window; audited loss, never sent
--
-- Additive only. SQLite cannot do ADD COLUMN IF NOT EXISTS — apply each ALTER
-- once and tolerate "duplicate column name" on replay.

ALTER TABLE tenant_spine_config ADD COLUMN memory_categories TEXT;
ALTER TABLE tenant_spine_config ADD COLUMN governance_defaults TEXT;

CREATE TABLE IF NOT EXISTS pipeline_outbox_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  event_type TEXT NOT NULL,             -- 'spine.written'
  payload TEXT NOT NULL,                -- JSON SpineWriteEvent
  status TEXT NOT NULL DEFAULT 'pending', -- pending | ready | sent | orphaned
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  ready_at TEXT,
  sent_at TEXT,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_pipeline_outbox_status
  ON pipeline_outbox_events(status, created_at);

CREATE INDEX IF NOT EXISTS idx_pipeline_outbox_tenant
  ON pipeline_outbox_events(tenant_id, status);
