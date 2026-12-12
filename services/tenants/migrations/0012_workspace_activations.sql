-- Agent Activation & Configuration Fabric (ADR-2026-11-02-01).
-- One append-only, versioned activation record per workspace. Re-applying an
-- identical configuration returns the latest version instead of a new row.
CREATE TABLE IF NOT EXISTS workspace_activations (
  workspace_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  config_json TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, version)
);

CREATE INDEX IF NOT EXISTS idx_workspace_activations_tenant
  ON workspace_activations (tenant_id, workspace_id, version DESC);
