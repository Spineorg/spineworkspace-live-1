-- ─── 099 · memory promotion schema reconcile (D1 / spine-cache) ────────────
--
-- Reconciles the drift between the live spine-cache `org_memory` table and the
-- Memory Promotion Engine contract (services/pipeline/src/memory-promoter.ts,
-- spine-hydration-lifecycle Phase 5), and creates the promotion audit table the
-- promoter writes on every decision (R6.6).
--
-- The live org_memory predates the promoter contract — it carries approved_by /
-- approved_at / version from an older lineage but lacks the columns the
-- promoter's INSERT binds (source_session_id, embedding, tier, handoff_id,
-- outcome_status). Without them every promote() throws on INSERT, the queue
-- message retries and lands in the DLQ — memory promotion silently dead.
--
-- memory_promotion_audit is created from
-- services/pipeline/migrations/0004_memory_promotion_audit.sql verbatim.
--
-- Additive only: no existing column is altered or removed. SQLite cannot do
-- ADD COLUMN IF NOT EXISTS — apply each ALTER once and tolerate
-- "duplicate column name" on replay.

ALTER TABLE org_memory ADD COLUMN source_session_id TEXT;
ALTER TABLE org_memory ADD COLUMN embedding TEXT;
ALTER TABLE org_memory ADD COLUMN tier TEXT DEFAULT 'standard';
ALTER TABLE org_memory ADD COLUMN handoff_id TEXT;
ALTER TABLE org_memory ADD COLUMN outcome_status TEXT;

CREATE TABLE IF NOT EXISTS memory_promotion_audit (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  entity_id TEXT NOT NULL,           -- source Spine entity (lineage_ref)
  signals TEXT NOT NULL DEFAULT '[]',-- JSON array of fired Promotion_Signals
  score REAL NOT NULL DEFAULT 0,
  category TEXT,
  promoted INTEGER NOT NULL DEFAULT 0,-- 1 = promoted to Memory, 0 = retained as Spine data
  governance_state TEXT,             -- approved | staging | n/a
  rationale TEXT,
  decided_by TEXT,                   -- 'memory-promoter' (or a human on override)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mpa_tenant_created
  ON memory_promotion_audit(tenant_id, created_at);

CREATE INDEX IF NOT EXISTS idx_mpa_entity
  ON memory_promotion_audit(tenant_id, entity_id);
