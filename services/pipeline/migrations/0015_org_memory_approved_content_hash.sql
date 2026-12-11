-- G37: bind memory approval decision to exact reviewed content hash.
ALTER TABLE org_memory ADD COLUMN approved_content_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_org_memory_approved_hash
  ON org_memory(tenant_id, approved_content_hash)
  WHERE approved_content_hash IS NOT NULL;
