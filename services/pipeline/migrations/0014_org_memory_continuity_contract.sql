-- Migration: 0014_org_memory_continuity_contract.sql
-- Description: org_memory schema-contract convergence (live Phase G finding F-V11).
--   Three writers (memory-promoter, intelligence/evolutionary-memory,
--   intelligence/handoff/outcome) and the continuity assembler each assumed a
--   different org_memory column set; 0004b matched none of them. This migration
--   adds the missing columns so ONE table serves all governed readers/writers.
-- Created: 2026-09-13

ALTER TABLE org_memory ADD COLUMN topic TEXT;
ALTER TABLE org_memory ADD COLUMN category TEXT DEFAULT 'general';
ALTER TABLE org_memory ADD COLUMN governance_state TEXT DEFAULT 'pending_review';
ALTER TABLE org_memory ADD COLUMN source_session_id TEXT;
ALTER TABLE org_memory ADD COLUMN handoff_id TEXT;
ALTER TABLE org_memory ADD COLUMN outcome_status TEXT;
ALTER TABLE org_memory ADD COLUMN metadata TEXT DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_org_memory_tenant_state ON org_memory(tenant_id, governance_state);
CREATE INDEX IF NOT EXISTS idx_org_memory_topic ON org_memory(topic);

-- F-V11 follow-up (live): 0004b declared type/title NOT NULL, but the governed
-- writers (memory-promoter, intelligence/handoff) author topic/category rows.
-- Rebuild with both axes nullable so one table serves all governed writers.
-- (Applied live by table rebuild; recorded here as the durable migration.)

-- NOTE for fresh environments: run the rebuild statement set from the
-- evidence addendum (live-phase-g-bundle.md) — SQLite cannot ALTER nullability.
