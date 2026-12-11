-- Operational coverage receipts written with the normalized account row.
CREATE TABLE IF NOT EXISTS workspace_hydration_evidence (
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  binding_id TEXT NOT NULL,
  binding_revision TEXT NOT NULL,
  record_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  record_updated_at TEXT NOT NULL,
  context_hash TEXT NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, binding_id, record_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_hydration_latest
  ON workspace_hydration_evidence (tenant_id, workspace_id, binding_id, binding_revision, observed_at DESC);
