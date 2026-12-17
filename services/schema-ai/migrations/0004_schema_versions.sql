-- Versioned, validated tenant/workspace schema applications (ADR-2026-11-02-01).
-- Idempotency: the same canonical schema for the same workspace resolves to the
-- existing row via UNIQUE (tenant_id, workspace_id, content_hash).
CREATE TABLE IF NOT EXISTS schema_versions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('validated')),
  schema_json TEXT NOT NULL,
  validation_json TEXT NOT NULL,
  applied_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, workspace_id, content_hash),
  UNIQUE (tenant_id, workspace_id, version)
);
CREATE INDEX IF NOT EXISTS idx_schema_versions_workspace
  ON schema_versions(tenant_id, workspace_id, version DESC);
