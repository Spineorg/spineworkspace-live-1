-- Keep pre-existing rows unscoped. A historical run has no recorded workspace
-- and must never be assigned to whichever workspace happens to be active today.
ALTER TABLE spine.intelligence_runs ADD COLUMN IF NOT EXISTS workspace_id text;

CREATE INDEX IF NOT EXISTS intelligence_runs_scope_created_idx
  ON spine.intelligence_runs (tenant_id, principal_id, workspace_id, created_at DESC, run_id DESC);
