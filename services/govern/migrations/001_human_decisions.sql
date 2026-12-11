-- Govern operational authority. Apply to Govern DB after capability authority 013.
-- Human reviews are separate from immutable policy evaluations. Never store tokens.
CREATE TABLE IF NOT EXISTS governance_human_decisions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  execution_plan_id TEXT NOT NULL,
  governance_decision_id TEXT NOT NULL,
  plan_hash TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject')),
  decided_by TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  UNIQUE (tenant_id, request_id),
  UNIQUE (tenant_id, execution_plan_id, decision)
);
CREATE INDEX IF NOT EXISTS idx_human_decisions_workspace
  ON governance_human_decisions (tenant_id, workspace_id, decided_at, id);
CREATE TRIGGER IF NOT EXISTS human_decisions_no_update
  BEFORE UPDATE ON governance_human_decisions BEGIN
  SELECT RAISE(ABORT, 'human_decisions_are_immutable');
END;
CREATE TRIGGER IF NOT EXISTS human_decisions_no_delete
  BEFORE DELETE ON governance_human_decisions BEGIN
  SELECT RAISE(ABORT, 'human_decisions_are_immutable');
END;
