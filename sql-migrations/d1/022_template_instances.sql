-- =============================================================================
-- 022_template_instances.sql
-- Versioned, tenant-bound canonical template instance registry (G15)
-- Targets: Cloudflare D1 (SQLite)
-- =============================================================================

CREATE TABLE IF NOT EXISTS template_instances (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  template_id TEXT NOT NULL,
  template_version INTEGER NOT NULL DEFAULT 1,
  policy_snapshot_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'archived')),
  data TEXT NOT NULL DEFAULT '{}',
  projection_bindings TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_template_instances_tenant_template
  ON template_instances(tenant_id, template_id, status);

CREATE INDEX IF NOT EXISTS idx_template_instances_tenant_workspace
  ON template_instances(tenant_id, workspace_id, status);
