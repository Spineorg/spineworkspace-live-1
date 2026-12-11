-- Migration 102: bind memory approval to exact reviewed content (G37)
-- Stores the SHA-256 of org_memory.content at approval time so grounding
-- can refuse stale rows if content mutates after review.

ALTER TABLE org_memory ADD COLUMN approved_content_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_org_memory_approved_hash
  ON org_memory(tenant_id, approved_content_hash)
  WHERE approved_content_hash IS NOT NULL;
