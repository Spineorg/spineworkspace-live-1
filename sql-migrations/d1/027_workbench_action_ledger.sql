-- Gateway Workbench action ledger, D1 only.
-- Applies once to an empty action ledger or the 0001_unified_schema baseline.
-- Inspect sqlite_master, table_info and the migration ledger before live apply:
-- older 001_initial_spine action_proposals (required situation_id, no status)
-- and already extended action_runs are different targets and must be reconciled first.
-- Retain all existing rows; never infer an approval, execution or verified outcome.

CREATE TABLE IF NOT EXISTS situations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  situation_key TEXT NOT NULL,
  signal_ids TEXT DEFAULT '[]',
  title TEXT,
  summary TEXT,
  severity TEXT CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  evidence_ref_ids TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS action_proposals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  situation_id TEXT REFERENCES situations(id) ON DELETE CASCADE,
  proposal_rank INTEGER,
  action_type TEXT NOT NULL,
  autonomy_level INTEGER CHECK (autonomy_level >= 0 AND autonomy_level <= 3),
  confidence_score REAL CHECK (confidence_score >= 0 AND confidence_score <= 1),
  parameters TEXT DEFAULT '{}',
  priority TEXT DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'cancelled')),
  created_at TEXT DEFAULT (datetime('now')),
  executed_at TEXT
);

CREATE TABLE IF NOT EXISTS action_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  action_proposal_id TEXT REFERENCES action_proposals(id) ON DELETE SET NULL,
  decision_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'success', 'failed', 'cancelled')),
  started_at TEXT,
  completed_at TEXT,
  result TEXT DEFAULT '{}',
  error_details TEXT,
  retry_count INTEGER DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  created_at TEXT DEFAULT (datetime('now'))
);

ALTER TABLE action_runs ADD COLUMN plan_id TEXT;
ALTER TABLE action_runs ADD COLUMN actor_id TEXT;
ALTER TABLE action_runs ADD COLUMN updated_at TEXT;

CREATE TABLE IF NOT EXISTS action_audit (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_id TEXT,
  capability_id TEXT,
  provider TEXT,
  context_id TEXT,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workbench_proposal_tenant_status
  ON action_proposals(tenant_id, action_type, status, created_at);
CREATE INDEX IF NOT EXISTS idx_workbench_run_tenant_plan
  ON action_runs(tenant_id, plan_id, created_at);
CREATE INDEX IF NOT EXISTS idx_workbench_audit_tenant_entity
  ON action_audit(tenant_id, entity_id, created_at);
