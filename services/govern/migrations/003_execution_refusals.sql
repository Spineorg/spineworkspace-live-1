-- Pre-dispatch refusals retain consumed approval and idempotency claims.
CREATE TABLE IF NOT EXISTS execution_refusals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  execution_plan_id TEXT NOT NULL,
  execution_id TEXT NOT NULL,
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  refused_at TEXT NOT NULL,
  UNIQUE(tenant_id, execution_id)
);
CREATE TRIGGER IF NOT EXISTS execution_refusals_no_update BEFORE UPDATE ON execution_refusals
BEGIN SELECT RAISE(ABORT, 'execution_refusals_are_immutable'); END;
CREATE TRIGGER IF NOT EXISTS execution_refusals_no_delete BEFORE DELETE ON execution_refusals
BEGIN SELECT RAISE(ABORT, 'execution_refusals_are_immutable'); END;
CREATE TRIGGER IF NOT EXISTS refusal_excludes_reconciliation BEFORE INSERT ON execution_refusals
WHEN EXISTS(SELECT 1 FROM execution_reconciliations r WHERE r.tenant_id=NEW.tenant_id AND r.execution_id=NEW.execution_id)
BEGIN SELECT RAISE(ABORT, 'execution_outcome_conflict'); END;
CREATE TRIGGER IF NOT EXISTS reconciliation_excludes_refusal BEFORE INSERT ON execution_reconciliations
WHEN EXISTS(SELECT 1 FROM execution_refusals r WHERE r.tenant_id=NEW.tenant_id AND r.execution_id=NEW.execution_id)
BEGIN SELECT RAISE(ABORT, 'execution_outcome_conflict'); END;
