-- Workspace settings are runtime restrictions, never credentials or business truth.
CREATE TABLE IF NOT EXISTS workspace_intelligence_controls (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
  policy_json TEXT NOT NULL, updated_at TEXT, updated_by TEXT, request_key TEXT,
  PRIMARY KEY (tenant_id, workspace_id)
);
CREATE TABLE IF NOT EXISTS workspace_intelligence_changes (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, request_key TEXT NOT NULL,
  expected_revision INTEGER NOT NULL, policy_json TEXT NOT NULL, actor_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, request_key), UNIQUE (tenant_id, workspace_id, expected_revision)
);
CREATE TABLE IF NOT EXISTS workspace_intelligence_previews (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, actor_id TEXT NOT NULL, id TEXT NOT NULL,
  request_hash TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, actor_id, id)
);
-- Read-only reasoning proposals. No row grants execution or creates canonical Work.
-- A claimed inference is never automatically repeated after an uncertain outcome.
CREATE TABLE IF NOT EXISTS workspace_twin_plans (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, actor_id TEXT NOT NULL,
  id TEXT NOT NULL, request_hash TEXT NOT NULL, claim_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('generating','complete','failed')),
  result_json TEXT, created_at TEXT NOT NULL, policy_revision INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, actor_id, id)
);
